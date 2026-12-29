import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { recomputeVisitTotalsInTx } from '@/db/visitTotals'
import type {
  AffectedRecordRef,
  BillItemRecord,
  CashClosingRecord,
  ClinicRecord,
  ComputerConfig,
  LocalOpRecord,
  PatientRecord,
  PaymentRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ReservedNumbersState,
  ServiceRecord,
  SyncedTableName,
  VisitRecord,
} from '@/db/types'
import {
  computeCashClosingPreview,
  formatReceiptNumber,
  formatVisitNumber,
  isWalkInSaleLocked,
} from '@/rules/cashier'
import { buildPatientSearchTokens, formatPatientNumber } from '@/rules/patients'
import {
  PENDING_BRAND_FILES_KEY,
  type PendingBrandFilesTask,
} from '@/sync/brandUpload'
import { beginLocalSave, endLocalSave } from '@/sync/pwa'

export interface OpMakerInfo {
  staffId: string
  username: string
  fullName: string
}

async function assertWalkInOpenForItems(
  db: ReturnType<typeof getHospitalDb>,
  visitId: string,
): Promise<void> {
  const visit = await db.visits.get(visitId)
  if (!visit?.is_walk_in) return
  const payment = await db.payments
    .where('visit_id')
    .equals(visitId)
    .filter((row) => isWalkInSaleLocked(visit, [row]))
    .first()
  if (payment) throw new Error('walk_in_sale_closed')
}

export type ClientOpType =
  | 'patient.create'
  | 'patient.update'
  | 'visit.open'
  | 'visit.move'
  | 'bill.add_items'
  | 'bill.cancel_item'
  | 'bill.set_price'
  | 'payment.record'
  | 'payment.refund'
  | 'payment.correct'
  | 'cash.close'
  | 'service.save'
  | 'product.save'
  | 'barcode.link'
  | 'clinic.save'

export interface EnqueueOpOptions {
  opId?: string
  createdAt?: string
  type: ClientOpType
  clinicId: string
  deviceId?: string
  maker: OpMakerInfo
  expectNewRecord?: boolean
  payload: Record<string, unknown>
  clearDraftScreen?: string
  clearDraftRow?: { screen: string; rowId: string }
  pendingBrandFilesTask?: PendingBrandFilesTask
}

export interface EnqueueOpResult extends LocalOpRecord {
  needsPatientNumberReplenish: boolean
  needsVisitNumberReplenish?: boolean
}

export async function allocateNextLocalOpSeq(
  db: ReturnType<typeof getHospitalDb>,
  preloadedSeqVal?: unknown,
): Promise<number> {
  const raw =
    preloadedSeqVal !== undefined
      ? preloadedSeqVal
      : (await db.device_settings.get('local_op_seq'))?.value
  let next = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
  if (next === 0) {
    const lastOp = await db.local_ops.orderBy('local_seq').last()
    next = lastOp?.local_seq ?? 0
  }
  next += 1
  await db.device_settings.put({ key: 'local_op_seq', value: next })
  return next
}

export async function enqueueAndApplyOp(
  hospitalCode: string,
  options: EnqueueOpOptions,
): Promise<EnqueueOpResult> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const opId = options.opId ?? crypto.randomUUID()
  const createdAt = options.createdAt ?? new Date().toISOString()
  const payload = { ...options.payload }
  let needsPatientNumberReplenish = false
  let needsVisitNumberReplenish = false
  let createdOp!: LocalOpRecord

  const primaryTable =
    options.type === 'patient.create' || options.type === 'patient.update'
      ? [db.patients]
      : options.type === 'visit.open'
        ? [
            db.visits,
            db.bill_items,
            db.payments,
            db.dispenses,
            db.patients,
            db.visit_totals,
          ]
        : options.type === 'visit.move'
          ? [
              db.visits,
              db.bill_items,
              db.payments,
              db.dispenses,
              db.patients,
              db.visit_totals,
            ]
          : options.type === 'bill.add_items' ||
              options.type === 'bill.cancel_item' ||
              options.type === 'bill.set_price'
            ? [
                db.bill_items,
                db.visits,
                db.payments,
                db.dispenses,
                db.visit_totals,
              ]
            : options.type === 'payment.record' ||
                options.type === 'payment.refund' ||
                options.type === 'payment.correct'
              ? [
                  db.payments,
                  db.visits,
                  db.bill_items,
                  db.dispenses,
                  db.visit_totals,
                ]
              : options.type === 'cash.close'
                ? [db.cash_closings, db.payments]
                : options.type === 'service.save'
                  ? [db.services]
                  : options.type === 'product.save'
                    ? [db.products, db.product_units]
                    : options.type === 'barcode.link'
                      ? [db.product_barcodes]
                      : [db.clinics]

  const tables = [
    ...primaryTable,
    db.local_ops,
    db.pending_marks,
    db.server_shadows,
    db.device_settings,
    ...(options.clearDraftScreen || options.clearDraftRow ? [db.drafts] : []),
  ]

  let resolvedDeviceId = options.deviceId ?? 'offline-device'

  beginLocalSave()
  try {
    await db.transaction('rw', tables, async () => {
      const affected: AffectedRecordRef[] = []

      const resolveDeviceInTx = async (computerVal?: unknown) => {
        if (options.deviceId) return
        const val =
          computerVal !== undefined
            ? computerVal
            : (await db.device_settings.get('computer'))?.value
        resolvedDeviceId =
          (val as { device_id?: string } | undefined)?.device_id ??
          'offline-device'
      }

      const saveShadowIfAbsent = async (
        table: SyncedTableName,
        id: string,
        existingRow: Record<string, unknown> | undefined,
      ) => {
        const key = `${table}:${id}`
        const existingShadow = await db.server_shadows.get(key)
        if (!existingShadow) {
          const seq =
            typeof existingRow?.seq === 'number' ? Number(existingRow.seq) : 0
          await db.server_shadows.put({
            key,
            table,
            record_id: id,
            seq,
            row: existingRow ? structuredClone(existingRow) : null,
          })
        }
      }

      const allocateNextReceiptNumber = async (): Promise<string> => {
        const [compEntry, recSeqEntry] = await db.device_settings.bulkGet([
          'computer',
          'receipt_seq',
        ])
        const comp = compEntry?.value as ComputerConfig | undefined
        const deviceNumber = comp?.device_number ?? 1
        const prev =
          typeof recSeqEntry?.value === 'number' &&
          Number.isFinite(recSeqEntry.value)
            ? recSeqEntry.value
            : 0
        const nextSeq = prev + 1
        await db.device_settings.put({ key: 'receipt_seq', value: nextSeq })
        if (!options.deviceId) {
          resolvedDeviceId = comp?.device_id ?? 'offline-device'
        }
        return formatReceiptNumber(deviceNumber, nextSeq)
      }

      if (options.type === 'patient.create') {
        const providedId = typeof payload.id === 'string' && payload.id
        const id = providedId ? String(payload.id) : crypto.randomUUID()
        payload.id = id

        let patientNumber =
          typeof payload.patient_number === 'string'
            ? payload.patient_number.trim()
            : ''
        let reservedToPut: ReservedNumbersState | null = null
        let seqEntryVal: unknown
        let lastPatientCreatedAtVal: unknown
        if (!patientNumber) {
          const [resEntry, seqEntry, lastPtEntry, compEntry] =
            await db.device_settings.bulkGet(
              options.deviceId
                ? [
                    'reserved_numbers',
                    'local_op_seq',
                    'last_patient_created_at',
                  ]
                : [
                    'reserved_numbers',
                    'local_op_seq',
                    'last_patient_created_at',
                    'computer',
                  ],
            )
          await resolveDeviceInTx(compEntry?.value)
          seqEntryVal = seqEntry?.value
          lastPatientCreatedAtVal = lastPtEntry?.value
          const reserved = (resEntry?.value as
            ReservedNumbersState | undefined) ?? {
            patient: [],
            visit: [],
          }
          const nextNum = reserved.patient.shift()
          if (nextNum === undefined) {
            throw new Error('no_reserved_patient_numbers')
          }
          patientNumber = formatPatientNumber(nextNum)
          reservedToPut = reserved
          if (reserved.patient.length < 100) {
            needsPatientNumberReplenish = true
          }
        } else {
          const [seqEntry, lastPtEntry, compEntry] =
            await db.device_settings.bulkGet(
              options.deviceId
                ? ['local_op_seq', 'last_patient_created_at']
                : ['local_op_seq', 'last_patient_created_at', 'computer'],
            )
          await resolveDeviceInTx(compEntry?.value)
          seqEntryVal = seqEntry?.value
          lastPatientCreatedAtVal = lastPtEntry?.value
        }
        payload.patient_number = patientNumber

        // Keep local created_at strictly monotonic when multiple patients are saved in the same ms
        let effectiveCreatedAt = createdAt
        if (typeof lastPatientCreatedAtVal === 'string') {
          const prevMs = Date.parse(lastPatientCreatedAtVal)
          const curMs = Date.parse(createdAt)
          if (
            Number.isFinite(prevMs) &&
            Number.isFinite(curMs) &&
            curMs <= prevMs &&
            prevMs - curMs < 60_000
          ) {
            effectiveCreatedAt = new Date(prevMs + 1).toISOString()
          }
        }

        let nextLocalSeq =
          typeof seqEntryVal === 'number' && Number.isFinite(seqEntryVal)
            ? seqEntryVal
            : 0
        if (nextLocalSeq === 0) {
          const lastOp = await db.local_ops.orderBy('local_seq').last()
          nextLocalSeq = lastOp?.local_seq ?? 0
        }
        nextLocalSeq += 1

        const existing =
          providedId && !options.expectNewRecord
            ? await db.patients.get(id)
            : undefined
        const record: PatientRecord = {
          id,
          clinic_id: options.clinicId,
          patient_number: patientNumber,
          full_name: String(payload.full_name ?? '').trim(),
          phone:
            typeof payload.phone === 'string' && payload.phone.trim()
              ? payload.phone.trim()
              : null,
          sex: (payload.sex as PatientRecord['sex']) ?? 'unknown',
          birth_date:
            typeof payload.birth_date === 'string' && payload.birth_date.trim()
              ? payload.birth_date.trim()
              : null,
          birth_date_is_estimated: Boolean(payload.birth_date_is_estimated),
          is_unknown_patient: Boolean(payload.is_unknown_patient),
          address:
            typeof payload.address === 'string' && payload.address.trim()
              ? payload.address.trim()
              : null,
          next_of_kin:
            typeof payload.next_of_kin === 'string' &&
            payload.next_of_kin.trim()
              ? payload.next_of_kin.trim()
              : null,
          created_by: options.maker.staffId,
          created_at: effectiveCreatedAt,
          seq: existing?.seq ?? 0,
        }
        record.search_tokens = buildPatientSearchTokens(record)
        affected.push({ table: 'patients', id })

        if (!existing) {
          // Fast path for brand-new patient creation inside the same atomic tx
          createdOp = {
            op_id: opId,
            type: options.type,
            device_id: resolvedDeviceId,
            created_at: effectiveCreatedAt,
            local_seq: nextLocalSeq,
            payload,
            maker_staff_id: options.maker.staffId,
            maker_name: options.maker.fullName,
            maker_username: options.maker.username,
            status: 'pending',
            seq: null,
            reason: null,
            detail: null,
            depends_on_op_id: null,
            affected_records: affected,
            retry_after_pull: false,
            attempts: 0,
            sent_at: null,
          }
          const settingsWrites: Array<{ key: string; value: unknown }> = [
            { key: 'local_op_seq', value: nextLocalSeq },
            { key: 'last_patient_created_at', value: effectiveCreatedAt },
          ]
          if (reservedToPut) {
            settingsWrites.push({
              key: 'reserved_numbers',
              value: reservedToPut,
            })
          }
          const writes: Array<Promise<unknown>> = [
            db.patients.put(record),
            db.server_shadows.put({
              key: `patients:${id}`,
              table: 'patients',
              record_id: id,
              seq: 0,
              row: null,
            }),
            db.local_ops.put(createdOp),
            db.pending_marks.put({
              key: `patients:${id}`,
              table: 'patients',
              record_id: id,
              op_id: opId,
              status: 'waiting',
            }),
            db.device_settings.bulkPut(settingsWrites),
            ...(options.clearDraftScreen
              ? [
                  db.drafts.delete(
                    `${options.maker.staffId}:${options.clearDraftScreen}`,
                  ),
                ]
              : []),
          ]
          await Promise.all(writes)
          return
        }

        await db.device_settings.put({
          key: 'last_patient_created_at',
          value: effectiveCreatedAt,
        })
        if (reservedToPut) {
          await db.device_settings.put({
            key: 'reserved_numbers',
            value: reservedToPut,
          })
        }
        await saveShadowIfAbsent(
          'patients',
          id,
          existing as unknown as Record<string, unknown>,
        )
        await db.patients.put(record)
      } else if (options.type === 'patient.update') {
        const id = String(payload.id)
        const existing = await db.patients.get(id)
        if (!existing) {
          throw new Error('patient_not_found_local')
        }
        await saveShadowIfAbsent(
          'patients',
          id,
          existing as unknown as Record<string, unknown>,
        )

        const updated: PatientRecord = {
          ...existing,
          full_name:
            payload.full_name !== undefined
              ? String(payload.full_name).trim()
              : existing.full_name,
          phone:
            payload.phone !== undefined
              ? payload.phone
                ? String(payload.phone).trim()
                : null
              : existing.phone,
          sex:
            payload.sex !== undefined
              ? (payload.sex as PatientRecord['sex'])
              : existing.sex,
          birth_date:
            payload.birth_date !== undefined
              ? payload.birth_date
                ? String(payload.birth_date).trim()
                : null
              : existing.birth_date,
          birth_date_is_estimated:
            payload.birth_date_is_estimated !== undefined
              ? Boolean(payload.birth_date_is_estimated)
              : existing.birth_date_is_estimated,
          is_unknown_patient:
            payload.is_unknown_patient !== undefined
              ? Boolean(payload.is_unknown_patient)
              : existing.is_unknown_patient,
          address:
            payload.address !== undefined
              ? payload.address
                ? String(payload.address).trim()
                : null
              : existing.address,
          next_of_kin:
            payload.next_of_kin !== undefined
              ? payload.next_of_kin
                ? String(payload.next_of_kin).trim()
                : null
              : existing.next_of_kin,
        }
        updated.search_tokens = buildPatientSearchTokens(updated)
        await db.patients.put(updated)
        affected.push({ table: 'patients', id })
      } else if (options.type === 'visit.open') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        let visitNumber =
          typeof payload.visit_number === 'string'
            ? payload.visit_number.trim()
            : ''
        if (!visitNumber) {
          const resEntry = await db.device_settings.get('reserved_numbers')
          const reserved = (resEntry?.value as
            ReservedNumbersState | undefined) ?? { patient: [], visit: [] }
          const nextNum = reserved.visit.shift()
          if (nextNum === undefined) {
            throw new Error('no_reserved_visit_numbers')
          }
          visitNumber = formatVisitNumber(nextNum)
          await db.device_settings.put({
            key: 'reserved_numbers',
            value: reserved,
          })
          if (reserved.visit.length < 100) {
            needsVisitNumberReplenish = true
          }
        }
        payload.visit_number = visitNumber
        const openedAt =
          typeof payload.opened_at === 'string' && payload.opened_at
            ? payload.opened_at
            : createdAt
        payload.opened_at = openedAt
        const visitRec: VisitRecord = {
          id,
          clinic_id: options.clinicId,
          patient_id:
            typeof payload.patient_id === 'string' && payload.patient_id
              ? payload.patient_id
              : null,
          visit_number: visitNumber,
          opened_at: openedAt,
          is_walk_in: Boolean(payload.is_walk_in),
          buyer_name:
            typeof payload.buyer_name === 'string' && payload.buyer_name.trim()
              ? payload.buyer_name.trim()
              : null,
          is_emergency: Boolean(payload.is_emergency),
          admitted_at: null,
          room_charge_rule: null,
          discharged_at: null,
          created_by: options.maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent('visits', id, undefined)
        await db.visits.put(visitRec)
        affected.push({ table: 'visits', id })

        const items = Array.isArray(payload.items) ? payload.items : []
        for (const rawItem of items) {
          const it = rawItem as Record<string, unknown>
          const itemId =
            typeof it.id === 'string' && it.id ? it.id : crypto.randomUUID()
          it.id = itemId
          const itemRec: BillItemRecord = {
            id: itemId,
            clinic_id: options.clinicId,
            visit_id: id,
            kind: (it.kind as BillItemRecord['kind']) ?? 'service',
            service_id:
              typeof it.service_id === 'string' ? it.service_id : null,
            product_id:
              typeof it.product_id === 'string' ? it.product_id : null,
            name: String(it.name ?? '').trim(),
            unit_name: String(it.unit_name ?? '').trim(),
            unit_size: Number(it.unit_size ?? 1),
            quantity: Number(it.quantity ?? 1),
            unit_price:
              it.unit_price === null || it.unit_price === undefined
                ? null
                : Number(it.unit_price),
            amount:
              it.amount === null || it.amount === undefined
                ? null
                : Number(it.amount),
            given_at: typeof it.given_at === 'string' ? it.given_at : null,
            cancelled_at: null,
            cancelled_by: null,
            cancel_reason: null,
            created_by: options.maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent('bill_items', itemId, undefined)
          await db.bill_items.put(itemRec)
          affected.push({ table: 'bill_items', id: itemId })
        }
      } else if (options.type === 'visit.move') {
        const visitId = String(payload.visit_id)
        const targetPatientId = String(payload.target_patient_id)
        const existing = await db.visits.get(visitId)
        if (!existing) throw new Error('visit_not_found_local')
        await saveShadowIfAbsent(
          'visits',
          visitId,
          existing as unknown as Record<string, unknown>,
        )
        await db.visits.put({
          ...existing,
          patient_id: targetPatientId,
          is_walk_in: false,
          buyer_name: null,
        })
        affected.push({ table: 'visits', id: visitId })
      } else if (options.type === 'bill.add_items') {
        const visitId = String(payload.visit_id)
        const items = Array.isArray(payload.items) ? payload.items : []
        if (items.length) await assertWalkInOpenForItems(db, visitId)
        for (const rawItem of items) {
          const it = rawItem as Record<string, unknown>
          const itemId =
            typeof it.id === 'string' && it.id ? it.id : crypto.randomUUID()
          it.id = itemId
          const itemRec: BillItemRecord = {
            id: itemId,
            clinic_id: options.clinicId,
            visit_id: visitId,
            kind: (it.kind as BillItemRecord['kind']) ?? 'service',
            service_id:
              typeof it.service_id === 'string' ? it.service_id : null,
            product_id:
              typeof it.product_id === 'string' ? it.product_id : null,
            name: String(it.name ?? '').trim(),
            unit_name: String(it.unit_name ?? '').trim(),
            unit_size: Number(it.unit_size ?? 1),
            quantity: Number(it.quantity ?? 1),
            unit_price:
              it.unit_price === null || it.unit_price === undefined
                ? null
                : Number(it.unit_price),
            amount:
              it.amount === null || it.amount === undefined
                ? null
                : Number(it.amount),
            given_at: typeof it.given_at === 'string' ? it.given_at : null,
            cancelled_at: null,
            cancelled_by: null,
            cancel_reason: null,
            created_by: options.maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent('bill_items', itemId, undefined)
          await db.bill_items.put(itemRec)
          affected.push({ table: 'bill_items', id: itemId })
        }
      } else if (options.type === 'bill.cancel_item') {
        const itemId = String(payload.bill_item_id)
        const existing = await db.bill_items.get(itemId)
        if (!existing) throw new Error('bill_item_not_found_local')
        await saveShadowIfAbsent(
          'bill_items',
          itemId,
          existing as unknown as Record<string, unknown>,
        )
        await db.bill_items.put({
          ...existing,
          cancelled_at: createdAt,
          cancelled_by: options.maker.staffId,
          cancel_reason: String(payload.reason ?? '').trim(),
        })
        affected.push({ table: 'bill_items', id: itemId })
      } else if (options.type === 'bill.set_price') {
        const itemId = String(payload.bill_item_id)
        const unitPrice = Number(payload.unit_price)
        const existing = await db.bill_items.get(itemId)
        if (!existing) throw new Error('bill_item_not_found_local')
        await saveShadowIfAbsent(
          'bill_items',
          itemId,
          existing as unknown as Record<string, unknown>,
        )
        await db.bill_items.put({
          ...existing,
          unit_price: unitPrice,
          amount: existing.quantity * unitPrice,
        })
        affected.push({ table: 'bill_items', id: itemId })
      } else if (options.type === 'payment.record') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const receiptNumber =
          typeof payload.receipt_number === 'string' &&
          payload.receipt_number.trim()
            ? payload.receipt_number.trim()
            : await allocateNextReceiptNumber()
        payload.receipt_number = receiptNumber
        const takenAt =
          typeof payload.taken_at === 'string' && payload.taken_at
            ? payload.taken_at
            : createdAt
        payload.taken_at = takenAt
        await resolveDeviceInTx(undefined)
        const paymentRec: PaymentRecord = {
          id,
          clinic_id: options.clinicId,
          visit_id: String(payload.visit_id),
          receipt_number: receiptNumber,
          kind: (payload.kind as 'payment' | 'deposit') ?? 'payment',
          method: String(payload.method),
          amount: Number(payload.amount),
          reference:
            typeof payload.reference === 'string' && payload.reference.trim()
              ? payload.reference.trim()
              : null,
          corrects_payment_id: null,
          reason: null,
          taken_at: takenAt,
          device_id: resolvedDeviceId,
          closing_id: null,
          created_by: options.maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent('payments', id, undefined)
        await db.payments.put(paymentRec)
        affected.push({ table: 'payments', id })
      } else if (options.type === 'payment.refund') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const origId = String(payload.corrects_payment_id)
        const orig = await db.payments.get(origId)
        if (!orig) throw new Error('payment_not_found_local')
        const receiptNumber =
          typeof payload.receipt_number === 'string' &&
          payload.receipt_number.trim()
            ? payload.receipt_number.trim()
            : await allocateNextReceiptNumber()
        payload.receipt_number = receiptNumber
        const takenAt =
          typeof payload.taken_at === 'string' && payload.taken_at
            ? payload.taken_at
            : createdAt
        payload.taken_at = takenAt
        await resolveDeviceInTx(undefined)
        const refundMethod =
          typeof payload.method === 'string' && payload.method.trim()
            ? payload.method.trim()
            : orig.method
        payload.method = refundMethod
        const refundRec: PaymentRecord = {
          id,
          clinic_id: options.clinicId,
          visit_id: String(payload.visit_id),
          receipt_number: receiptNumber,
          kind: 'refund',
          method: refundMethod,
          amount: -Math.abs(Number(payload.amount)),
          reference: null,
          corrects_payment_id: origId,
          reason: String(payload.reason ?? '').trim(),
          taken_at: takenAt,
          device_id: resolvedDeviceId,
          closing_id: null,
          created_by: options.maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent('payments', id, undefined)
        await db.payments.put(refundRec)
        affected.push({ table: 'payments', id })
      } else if (options.type === 'payment.correct') {
        const origId = String(payload.corrects_payment_id)
        const orig = await db.payments.get(origId)
        if (!orig) throw new Error('payment_not_found_local')
        const corrId =
          typeof payload.correction_payment_id === 'string' &&
          payload.correction_payment_id
            ? payload.correction_payment_id
            : crypto.randomUUID()
        payload.correction_payment_id = corrId
        const corrReceipt =
          typeof payload.correction_receipt_number === 'string' &&
          payload.correction_receipt_number.trim()
            ? payload.correction_receipt_number.trim()
            : await allocateNextReceiptNumber()
        payload.correction_receipt_number = corrReceipt

        const newAmount = Number(payload.new_amount ?? 0)
        await resolveDeviceInTx(undefined)
        const reason = String(payload.reason ?? '').trim()

        const corrRec: PaymentRecord = {
          id: corrId,
          clinic_id: options.clinicId,
          visit_id: String(payload.visit_id),
          receipt_number: corrReceipt,
          kind: 'correction',
          method: orig.method,
          amount: -orig.amount,
          reference: null,
          corrects_payment_id: origId,
          reason,
          taken_at: orig.taken_at,
          device_id: resolvedDeviceId,
          closing_id: null,
          created_by: options.maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent('payments', corrId, undefined)
        await db.payments.put(corrRec)
        affected.push({ table: 'payments', id: corrId })

        if (newAmount > 0) {
          const newId =
            typeof payload.new_payment_id === 'string' && payload.new_payment_id
              ? payload.new_payment_id
              : crypto.randomUUID()
          payload.new_payment_id = newId
          const newReceipt =
            typeof payload.new_receipt_number === 'string' &&
            payload.new_receipt_number.trim()
              ? payload.new_receipt_number.trim()
              : await allocateNextReceiptNumber()
          payload.new_receipt_number = newReceipt
          const newRec: PaymentRecord = {
            id: newId,
            clinic_id: options.clinicId,
            visit_id: String(payload.visit_id),
            receipt_number: newReceipt,
            kind: orig.kind === 'deposit' ? 'deposit' : 'payment',
            method: String(payload.new_method),
            amount: newAmount,
            reference:
              typeof payload.new_reference === 'string' &&
              payload.new_reference.trim()
                ? payload.new_reference.trim()
                : null,
            corrects_payment_id: origId,
            reason,
            taken_at: orig.taken_at,
            device_id: resolvedDeviceId,
            closing_id: null,
            created_by: options.maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent('payments', newId, undefined)
          await db.payments.put(newRec)
          affected.push({ table: 'payments', id: newId })
        } else {
          payload.new_payment_id = null
          payload.new_receipt_number = null
        }
      } else if (options.type === 'cash.close') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const paymentIds = Array.isArray(payload.payment_ids)
          ? (payload.payment_ids as string[])
          : []
        await resolveDeviceInTx(undefined)

        const allClinicPayments = await db.payments
          .where('clinic_id')
          .equals(options.clinicId)
          .toArray()
        const preview = computeCashClosingPreview(
          allClinicPayments,
          options.maker.staffId,
          resolvedDeviceId,
          [],
        )

        const countedCash = Number(payload.counted_cash ?? 0)
        const closingRec: CashClosingRecord = {
          id,
          clinic_id: options.clinicId,
          cashier_id: options.maker.staffId,
          device_id: resolvedDeviceId,
          closed_at: String(payload.closed_at ?? createdAt),
          expected_by_method: preview.expectedByMethod,
          corrections_by_method: preview.correctionsByMethod,
          counted_cash: countedCash,
          difference: countedCash - preview.expectedCash,
          note:
            typeof payload.note === 'string' && payload.note.trim()
              ? payload.note.trim()
              : null,
          created_by: options.maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent('cash_closings', id, undefined)
        await db.cash_closings.put(closingRec)
        affected.push({ table: 'cash_closings', id })

        const targetPayments = (await db.payments.bulkGet(paymentIds)).filter(
          (p): p is PaymentRecord => Boolean(p),
        )
        for (const p of targetPayments) {
          await saveShadowIfAbsent(
            'payments',
            p.id,
            p as unknown as Record<string, unknown>,
          )
          await db.payments.put({ ...p, closing_id: id })
          affected.push({ table: 'payments', id: p.id })
        }
      } else if (options.type === 'service.save') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const existing = await db.services.get(id)
        await saveShadowIfAbsent(
          'services',
          id,
          existing as Record<string, unknown> | undefined,
        )
        const record: ServiceRecord = {
          id,
          clinic_id: options.clinicId,
          name: String(payload.name ?? '').trim(),
          category: String(payload.category ?? 'other'),
          price:
            payload.price === null || payload.price === undefined
              ? null
              : Number(payload.price),
          active: payload.active === undefined ? true : Boolean(payload.active),
          created_by: existing?.created_by ?? options.maker.staffId,
          created_at: existing?.created_at ?? createdAt,
          seq: existing?.seq ?? 0,
        }
        await db.services.put(record)
        affected.push({ table: 'services', id })
      } else if (options.type === 'product.save') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const existing = await db.products.get(id)
        await saveShadowIfAbsent(
          'products',
          id,
          existing as Record<string, unknown> | undefined,
        )
        const prod: ProductRecord = {
          id,
          clinic_id: options.clinicId,
          name: String(payload.name ?? '').trim(),
          strength:
            typeof payload.strength === 'string'
              ? payload.strength.trim()
              : null,
          form: typeof payload.form === 'string' ? payload.form.trim() : null,
          category: String(payload.category ?? ''),
          smallest_unit_name: String(payload.smallest_unit_name ?? ''),
          low_stock_level: Number(payload.low_stock_level ?? 0),
          active: payload.active === undefined ? true : Boolean(payload.active),
          created_by: existing?.created_by ?? options.maker.staffId,
          created_at: existing?.created_at ?? createdAt,
          seq: existing?.seq ?? 0,
        }
        await db.products.put(prod)
        affected.push({ table: 'products', id })

        const units = Array.isArray(payload.units) ? payload.units : []
        for (const rawUnit of units) {
          const u = rawUnit as Record<string, unknown>
          const uid = String(u.id)
          const existingUnit = await db.product_units.get(uid)
          await saveShadowIfAbsent(
            'product_units',
            uid,
            existingUnit as Record<string, unknown> | undefined,
          )
          const unitRec: ProductUnitRecord = {
            id: uid,
            clinic_id: options.clinicId,
            product_id: id,
            name: String(u.name ?? '').trim(),
            size: Number(u.size ?? 1),
            selling_price:
              u.selling_price === null || u.selling_price === undefined
                ? null
                : Number(u.selling_price),
            active: u.active === undefined ? true : Boolean(u.active),
            created_by: existingUnit?.created_by ?? options.maker.staffId,
            created_at: existingUnit?.created_at ?? createdAt,
            seq: existingUnit?.seq ?? 0,
          }
          await db.product_units.put(unitRec)
          affected.push({ table: 'product_units', id: uid })
        }
      } else if (options.type === 'barcode.link') {
        const id =
          typeof payload.id === 'string' && payload.id
            ? payload.id
            : crypto.randomUUID()
        payload.id = id
        const existing = await db.product_barcodes.get(id)
        await saveShadowIfAbsent(
          'product_barcodes',
          id,
          existing as Record<string, unknown> | undefined,
        )
        const barcode: ProductBarcodeRecord = {
          id,
          clinic_id: options.clinicId,
          product_id: String(payload.product_id),
          unit_id: String(payload.unit_id),
          code: String(payload.code ?? '').trim(),
          active: payload.active === undefined ? true : Boolean(payload.active),
          created_by: existing?.created_by ?? options.maker.staffId,
          created_at: existing?.created_at ?? createdAt,
          seq: existing?.seq ?? 0,
        }
        await db.product_barcodes.put(barcode)
        affected.push({ table: 'product_barcodes', id })
      } else if (options.type === 'clinic.save') {
        const existing = await db.clinics.get(options.clinicId)
        if (existing) {
          await saveShadowIfAbsent(
            'clinics',
            options.clinicId,
            existing as unknown as Record<string, unknown>,
          )
          const updated: ClinicRecord = {
            ...existing,
            name:
              payload.name !== undefined ? String(payload.name) : existing.name,
            short_name:
              payload.short_name !== undefined
                ? String(payload.short_name)
                : existing.short_name,
            logo:
              payload.logo !== undefined
                ? (payload.logo as string | null)
                : existing.logo,
            main_colour:
              payload.main_colour !== undefined
                ? String(payload.main_colour)
                : existing.main_colour,
            phone:
              payload.phone !== undefined
                ? (payload.phone as string | null)
                : existing.phone,
            address:
              payload.address !== undefined
                ? (payload.address as string | null)
                : existing.address,
            receipt_footer:
              payload.receipt_footer !== undefined
                ? (payload.receipt_footer as string | null)
                : existing.receipt_footer,
            paper_width:
              payload.paper_width !== undefined
                ? String(payload.paper_width)
                : existing.paper_width,
            default_language:
              payload.default_language !== undefined
                ? String(payload.default_language)
                : existing.default_language,
            unpaid_dispensing:
              payload.unpaid_dispensing !== undefined
                ? String(payload.unpaid_dispensing)
                : existing.unpaid_dispensing,
            room_charge_rule:
              payload.room_charge_rule !== undefined
                ? String(payload.room_charge_rule)
                : existing.room_charge_rule,
            expiry_warning_days:
              payload.expiry_warning_days !== undefined
                ? Number(payload.expiry_warning_days)
                : existing.expiry_warning_days,
            cash_handover_enabled:
              payload.cash_handover_enabled !== undefined
                ? Boolean(payload.cash_handover_enabled)
                : existing.cash_handover_enabled,
            cash_handover_receiver:
              payload.cash_handover_receiver === 'accountant' ||
              payload.cash_handover_receiver === 'treasurer' ||
              payload.cash_handover_receiver === 'both'
                ? payload.cash_handover_receiver
                : existing.cash_handover_receiver,
            cash_handover_from:
              payload.cash_handover_enabled === true &&
              existing.cash_handover_enabled === false
                ? createdAt
                : existing.cash_handover_from,
          }
          await db.clinics.put(updated)
          affected.push({ table: 'clinics', id: options.clinicId })
        }
      }

      // Find causal dependency if any target record already has a pending or rejected op
      let dependsOnOpId: string | null = null
      for (const ref of affected) {
        const existingMark = await db.pending_marks.get(
          `${ref.table}:${ref.id}`,
        )
        if (existingMark) {
          const existingOp = await db.local_ops.get(existingMark.op_id)
          if (
            existingOp &&
            (existingOp.status === 'pending' ||
              existingOp.status === 'rejected')
          ) {
            dependsOnOpId = existingOp.op_id
            break
          }
        }
      }

      const [nextLocalSeq] = await Promise.all([
        allocateNextLocalOpSeq(db),
        resolveDeviceInTx(undefined),
      ])

      createdOp = {
        op_id: opId,
        type: options.type,
        device_id: resolvedDeviceId,
        created_at: createdAt,
        local_seq: nextLocalSeq,
        payload,
        maker_staff_id: options.maker.staffId,
        maker_name: options.maker.fullName,
        maker_username: options.maker.username,
        status: 'pending',
        seq: null,
        reason: null,
        detail: null,
        depends_on_op_id: dependsOnOpId,
        affected_records: affected,
        retry_after_pull: false,
        attempts: 0,
        sent_at: null,
      }

      await db.local_ops.put(createdOp)
      for (const ref of affected) {
        await db.pending_marks.put({
          key: `${ref.table}:${ref.id}`,
          table: ref.table,
          record_id: ref.id,
          op_id: opId,
          status: 'waiting',
        })
      }
      if (options.clearDraftScreen) {
        await db.drafts.delete(
          `${options.maker.staffId}:${options.clearDraftScreen}`,
        )
      }
      if (options.clearDraftRow) {
        const draftKey = `${options.maker.staffId}:${options.clearDraftRow.screen}`
        const existingDraft = await db.drafts.get(draftKey)
        const rowsObj = existingDraft?.data?.rows as
          Record<string, unknown> | undefined
        if (
          existingDraft &&
          rowsObj &&
          options.clearDraftRow.rowId in rowsObj
        ) {
          const nextRows = { ...rowsObj }
          delete nextRows[options.clearDraftRow.rowId]
          if (Object.keys(nextRows).length === 0) {
            await db.drafts.delete(draftKey)
          } else {
            await db.drafts.put({
              ...existingDraft,
              data: { ...existingDraft.data, rows: nextRows },
              updated_at: createdAt,
            })
          }
        }
      }
      if (options.pendingBrandFilesTask) {
        await db.device_settings.put({
          key: PENDING_BRAND_FILES_KEY,
          value: options.pendingBrandFilesTask,
        })
      }

      const visitIdsToRecompute = new Set<string>()
      for (const ref of affected) {
        if (ref.table === 'visits') {
          visitIdsToRecompute.add(ref.id)
        } else if (ref.table === 'bill_items') {
          const itemRow = await db.bill_items.get(ref.id)
          if (itemRow?.visit_id) visitIdsToRecompute.add(itemRow.visit_id)
        } else if (ref.table === 'payments' && options.type !== 'cash.close') {
          const payRow = await db.payments.get(ref.id)
          if (payRow?.visit_id) visitIdsToRecompute.add(payRow.visit_id)
        }
      }
      if (visitIdsToRecompute.size > 0) {
        await recomputeVisitTotalsInTx(db, visitIdsToRecompute)
      }
    })
  } finally {
    endLocalSave()
  }

  globalThis.setTimeout(() => {
    notifyHospitalDbChanged(code)
  }, 0)
  return {
    ...createdOp,
    needsPatientNumberReplenish,
    needsVisitNumberReplenish,
  }
}

export interface AtomicBillItemsAndPaymentInput {
  clinicId: string
  visitId: string
  deviceId?: string
  maker: OpMakerInfo
  items: Array<Record<string, unknown>>
  payment?: {
    id?: string
    receipt_number?: string
    kind: 'payment' | 'deposit'
    method: string
    amount: number
    reference?: string | null
    taken_at?: string
  }
  clearDraftScreen?: string
  createdAt?: string
  pendingVisit?: {
    patient_id: string | null
    is_walk_in: boolean
    buyer_name: string | null
    is_emergency: boolean
    opened_at?: string
  }
}

/**
 * Saves unsaved bill draft items first (in visit.open when the visit is not saved yet,
 * otherwise bill.add_items) and optional payment second in ONE atomic Dexie transaction
 * as distinct ops in exact order, skipping any item id already saved, updating visit_totals,
 * and clearing the draft atomically.
 */
export async function enqueueBillItemsAndPaymentAtomic(
  hospitalCode: string,
  input: AtomicBillItemsAndPaymentInput,
): Promise<{
  itemsOp: LocalOpRecord | null
  paymentOp: LocalOpRecord | null
  paymentRecord: PaymentRecord | null
  visitRecord: VisitRecord | null
  needsVisitNumberReplenish: boolean
}> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const createdAt = input.createdAt ?? new Date().toISOString()

  let itemsOp: LocalOpRecord | null = null
  let paymentOp: LocalOpRecord | null = null
  let paymentRecord: PaymentRecord | null = null
  let visitRecord: VisitRecord | null = null
  let needsVisitNumberReplenish = false

  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.visits,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.visit_totals,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const compVal = (await db.device_settings.get('computer'))?.value as
          ComputerConfig | undefined
        const resolvedDeviceId =
          input.deviceId ?? compVal?.device_id ?? 'offline-device'
        const deviceNumber = compVal?.device_number ?? 1

        // 1. Save new items (skipping any item id already saved locally, e.g. from another window)
        const existingVisit = await db.visits.get(input.visitId)
        visitRecord = existingVisit ?? null

        const candidateIds = input.items
          .map((raw) => (typeof raw.id === 'string' && raw.id ? raw.id : ''))
          .filter(Boolean)
        const existingItems =
          candidateIds.length > 0
            ? await db.bill_items.bulkGet(candidateIds)
            : []
        const existingItemIds = new Set<string>()
        for (const row of existingItems) {
          if (row) existingItemIds.add(row.id)
        }
        const unsavedRawItems = input.items.filter((raw) => {
          const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
          return !id || !existingItemIds.has(id)
        })

        if (unsavedRawItems.length > 0 && existingVisit?.is_walk_in) {
          await assertWalkInOpenForItems(db, input.visitId)
        }

        const shouldCreateVisit =
          !existingVisit &&
          Boolean(input.pendingVisit) &&
          unsavedRawItems.length > 0

        if (unsavedRawItems.length > 0) {
          const opId = crypto.randomUUID()
          const normalizedItems: Array<Record<string, unknown>> = []
          const affected: AffectedRecordRef[] = []

          if (shouldCreateVisit && input.pendingVisit) {
            const resEntry = await db.device_settings.get('reserved_numbers')
            const reserved = (resEntry?.value as
              ReservedNumbersState | undefined) ?? { patient: [], visit: [] }
            const nextNum = reserved.visit.shift()
            if (nextNum === undefined) {
              throw new Error('no_reserved_visit_numbers')
            }
            const visitNumber = formatVisitNumber(nextNum)
            await db.device_settings.put({
              key: 'reserved_numbers',
              value: reserved,
            })
            if (reserved.visit.length < 100) {
              needsVisitNumberReplenish = true
            }
            const openedAt = input.pendingVisit.opened_at ?? createdAt
            const newVisit: VisitRecord = {
              id: input.visitId,
              clinic_id: input.clinicId,
              patient_id: input.pendingVisit.is_walk_in
                ? null
                : input.pendingVisit.patient_id,
              visit_number: visitNumber,
              opened_at: openedAt,
              is_walk_in: input.pendingVisit.is_walk_in,
              buyer_name: input.pendingVisit.is_walk_in
                ? input.pendingVisit.buyer_name?.trim() || null
                : null,
              is_emergency: input.pendingVisit.is_emergency,
              admitted_at: null,
              room_charge_rule: null,
              discharged_at: null,
              created_by: input.maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            await db.server_shadows.put({
              key: `visits:${input.visitId}`,
              table: 'visits',
              record_id: input.visitId,
              seq: 0,
              row: null,
            })
            await db.visits.put(newVisit)
            visitRecord = newVisit
            affected.push({ table: 'visits', id: input.visitId })
          }

          for (const rawItem of unsavedRawItems) {
            const itemId =
              typeof rawItem.id === 'string' && rawItem.id
                ? rawItem.id
                : crypto.randomUUID()
            const itemRec: BillItemRecord = {
              id: itemId,
              clinic_id: input.clinicId,
              visit_id: input.visitId,
              kind: (rawItem.kind as BillItemRecord['kind']) ?? 'service',
              service_id:
                typeof rawItem.service_id === 'string'
                  ? rawItem.service_id
                  : null,
              product_id:
                typeof rawItem.product_id === 'string'
                  ? rawItem.product_id
                  : null,
              name: String(rawItem.name ?? '').trim(),
              unit_name: String(rawItem.unit_name ?? '').trim(),
              unit_size: Number(rawItem.unit_size ?? 1),
              quantity: Number(rawItem.quantity ?? 1),
              unit_price:
                rawItem.unit_price === null || rawItem.unit_price === undefined
                  ? null
                  : Number(rawItem.unit_price),
              amount:
                rawItem.amount === null || rawItem.amount === undefined
                  ? null
                  : Number(rawItem.amount),
              given_at:
                typeof rawItem.given_at === 'string' ? rawItem.given_at : null,
              cancelled_at: null,
              cancelled_by: null,
              cancel_reason: null,
              created_by: input.maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            normalizedItems.push({
              id: itemRec.id,
              kind: itemRec.kind,
              service_id: itemRec.service_id,
              product_id: itemRec.product_id,
              name: itemRec.name,
              unit_name: itemRec.unit_name,
              unit_size: itemRec.unit_size,
              quantity: itemRec.quantity,
              unit_price: itemRec.unit_price,
              amount: itemRec.amount,
              given_at: itemRec.given_at,
            })
            await db.server_shadows.put({
              key: `bill_items:${itemId}`,
              table: 'bill_items',
              record_id: itemId,
              seq: 0,
              row: null,
            })
            await db.bill_items.put(itemRec)
            affected.push({ table: 'bill_items', id: itemId })
          }

          let dependsOnOpId: string | null = null
          if (!shouldCreateVisit) {
            const visitMark = await db.pending_marks.get(
              `visits:${input.visitId}`,
            )
            if (visitMark) {
              const visitOp = await db.local_ops.get(visitMark.op_id)
              if (
                visitOp &&
                (visitOp.status === 'pending' || visitOp.status === 'rejected')
              ) {
                dependsOnOpId = visitOp.op_id
              }
            }
          }

          const localSeq = await allocateNextLocalOpSeq(db)
          itemsOp =
            shouldCreateVisit && visitRecord
              ? {
                  op_id: opId,
                  type: 'visit.open',
                  device_id: resolvedDeviceId,
                  created_at: createdAt,
                  local_seq: localSeq,
                  payload: {
                    id: visitRecord.id,
                    patient_id: visitRecord.patient_id,
                    visit_number: visitRecord.visit_number,
                    opened_at: visitRecord.opened_at,
                    is_walk_in: visitRecord.is_walk_in,
                    buyer_name: visitRecord.buyer_name,
                    is_emergency: visitRecord.is_emergency,
                    items: normalizedItems,
                  },
                  maker_staff_id: input.maker.staffId,
                  maker_name: input.maker.fullName,
                  maker_username: input.maker.username,
                  status: 'pending',
                  seq: null,
                  reason: null,
                  detail: null,
                  depends_on_op_id: null,
                  affected_records: affected,
                  retry_after_pull: false,
                  attempts: 0,
                  sent_at: null,
                }
              : {
                  op_id: opId,
                  type: 'bill.add_items',
                  device_id: resolvedDeviceId,
                  created_at: createdAt,
                  local_seq: localSeq,
                  payload: {
                    visit_id: input.visitId,
                    items: normalizedItems,
                  },
                  maker_staff_id: input.maker.staffId,
                  maker_name: input.maker.fullName,
                  maker_username: input.maker.username,
                  status: 'pending',
                  seq: null,
                  reason: null,
                  detail: null,
                  depends_on_op_id: dependsOnOpId,
                  affected_records: affected,
                  retry_after_pull: false,
                  attempts: 0,
                  sent_at: null,
                }
          await db.local_ops.put(itemsOp)
          for (const ref of affected) {
            await db.pending_marks.put({
              key: `${ref.table}:${ref.id}`,
              table: ref.table,
              record_id: ref.id,
              op_id: opId,
              status: 'waiting',
            })
          }
        }

        // 2. Save payment.record op second (if taking payment)
        if (input.payment) {
          const payOpId = crypto.randomUUID()
          const payId = input.payment.id ?? crypto.randomUUID()
          const recSeqVal = (await db.device_settings.get('receipt_seq'))?.value
          const prevRec =
            typeof recSeqVal === 'number' && Number.isFinite(recSeqVal)
              ? recSeqVal
              : 0
          const nextRec = input.payment.receipt_number ? prevRec : prevRec + 1
          const receiptNumber =
            input.payment.receipt_number?.trim() ||
            formatReceiptNumber(deviceNumber, nextRec)
          if (!input.payment.receipt_number) {
            await db.device_settings.put({ key: 'receipt_seq', value: nextRec })
          }

          const takenAt = input.payment.taken_at ?? createdAt
          const payRec: PaymentRecord = {
            id: payId,
            clinic_id: input.clinicId,
            visit_id: input.visitId,
            receipt_number: receiptNumber,
            kind: input.payment.kind,
            method: input.payment.method,
            amount: input.payment.amount,
            reference:
              input.payment.reference && input.payment.reference.trim()
                ? input.payment.reference.trim()
                : null,
            corrects_payment_id: null,
            reason: null,
            taken_at: takenAt,
            device_id: resolvedDeviceId,
            closing_id: null,
            created_by: input.maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await db.server_shadows.put({
            key: `payments:${payId}`,
            table: 'payments',
            record_id: payId,
            seq: 0,
            row: null,
          })
          await db.payments.put(payRec)
          paymentRecord = payRec

          let dependsOnOpId: string | null = itemsOp?.op_id ?? null
          if (!dependsOnOpId) {
            const visitMark = await db.pending_marks.get(
              `visits:${input.visitId}`,
            )
            if (visitMark) {
              const visitOp = await db.local_ops.get(visitMark.op_id)
              if (
                visitOp &&
                (visitOp.status === 'pending' || visitOp.status === 'rejected')
              ) {
                dependsOnOpId = visitOp.op_id
              }
            }
          }

          const payLocalSeq = await allocateNextLocalOpSeq(db)
          paymentOp = {
            op_id: payOpId,
            type: 'payment.record',
            device_id: resolvedDeviceId,
            created_at: createdAt,
            local_seq: payLocalSeq,
            payload: {
              id: payId,
              visit_id: input.visitId,
              receipt_number: receiptNumber,
              kind: input.payment.kind,
              method: input.payment.method,
              amount: input.payment.amount,
              reference: payRec.reference,
              taken_at: takenAt,
            },
            maker_staff_id: input.maker.staffId,
            maker_name: input.maker.fullName,
            maker_username: input.maker.username,
            status: 'pending',
            seq: null,
            reason: null,
            detail: null,
            depends_on_op_id: dependsOnOpId,
            affected_records: [{ table: 'payments', id: payId }],
            retry_after_pull: false,
            attempts: 0,
            sent_at: null,
          }
          await db.local_ops.put(paymentOp)
          await db.pending_marks.put({
            key: `payments:${payId}`,
            table: 'payments',
            record_id: payId,
            op_id: payOpId,
            status: 'waiting',
          })
        }

        if (input.clearDraftScreen) {
          await db.drafts.delete(
            `${input.maker.staffId}:${input.clearDraftScreen}`,
          )
        }

        if (visitRecord || (await db.visits.get(input.visitId))) {
          await recomputeVisitTotalsInTx(db, [input.visitId])
        }
      },
    )
  } finally {
    endLocalSave()
  }

  globalThis.setTimeout(() => {
    notifyHospitalDbChanged(code)
  }, 0)

  return {
    itemsOp,
    paymentOp,
    paymentRecord,
    visitRecord,
    needsVisitNumberReplenish,
  }
}
