import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type {
  AffectedRecordRef,
  ClinicRecord,
  LocalOpRecord,
  PatientRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ReservedNumbersState,
  ServiceRecord,
  SyncedTableName,
} from '@/db/types'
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

export interface EnqueueOpOptions {
  opId?: string
  createdAt?: string
  type:
    | 'patient.create'
    | 'patient.update'
    | 'service.save'
    | 'product.save'
    | 'barcode.link'
    | 'clinic.save'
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
  let createdOp!: LocalOpRecord

  const primaryTable =
    options.type === 'patient.create' || options.type === 'patient.update'
      ? [db.patients]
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
    })
  } finally {
    endLocalSave()
  }

  globalThis.setTimeout(() => {
    notifyHospitalDbChanged(code)
  }, 0)
  return { ...createdOp, needsPatientNumberReplenish }
}
