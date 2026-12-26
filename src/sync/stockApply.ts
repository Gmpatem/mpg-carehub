import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type {
  AffectedRecordRef,
  BatchRecord,
  BillItemRecord,
  ComputerConfig,
  DispenseRecord,
  LocalOpRecord,
  PatientRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ReservedNumbersState,
  StockDocumentRecord,
  StockCheckRecord,
  StockCountLineRecord,
  StockMovementRecord,
  StockRequestRecord,
  VisitRecord,
} from '@/db/types'
import { recomputeVisitTotalsInTx } from '@/db/visitTotals'
import { formatPatientNumber, buildPatientSearchTokens } from '@/rules/patients'
import { formatVisitNumber } from '@/rules/cashier'
import { computeBatchId, normalizeBatchNumber } from '@/rules/stock'
import { allocateNextLocalOpSeq, type OpMakerInfo } from '@/sync/localApply'
import type { BillTakeOffReturnPayload } from '@/sync/ops/bill.take_off_return'
import type { DispenseRecordPayload } from '@/sync/ops/dispense.record'
import type { DispenseReturnPayload } from '@/sync/ops/dispense.return'
import type { ProductAddPayload } from '@/sync/ops/product.add'
import type { StockCloseRequestPayload } from '@/sync/ops/stock.close_request'
import type { StockCountPayload } from '@/sync/ops/stock.count'
import type { StockFixDeliveryPayload } from '@/sync/ops/stock.fix_delivery'
import type { StockGivePayload } from '@/sync/ops/stock.give'
import type { StockOpeningPayload } from '@/sync/ops/stock.opening'
import type { StockReceivePayload } from '@/sync/ops/stock.receive'
import type { StockRemovePayload } from '@/sync/ops/stock.remove'
import type { StockRequestPayload } from '@/sync/ops/stock.request'
import type { StockTransferPayload } from '@/sync/ops/stock.transfer'
import { beginLocalSave, endLocalSave } from '@/sync/pwa'
import { getHospitalSyncEngine } from '@/sync/receiver'

export type StockOpType =
  | 'dispense.record'
  | 'dispense.return'
  | 'bill.take_off_return'
  | 'stock.receive'
  | 'stock.fix_delivery'
  | 'stock.transfer'
  | 'stock.confirm_transfer'
  | 'stock.request'
  | 'stock.close_request'
  | 'stock.give'
  | 'stock.remove'
  | 'stock.count'
  | 'stock.check'
  | 'stock.opening'
  | 'product.add'
  | 'pharmacy.close_shift'

interface ActorInput {
  hospitalCode: string
  clinicId: string
  staffId?: string
  deviceId?: string
  createdAt?: string
  clearDraftScreen?: string
}

async function resolveActor(
  code: string,
  preferredStaffId?: string,
  preferredDeviceId?: string,
): Promise<{ maker: OpMakerInfo; deviceId: string }> {
  const db = getHospitalDb(code)
  const [staffRec, computerEntry] = await Promise.all([
    preferredStaffId
      ? db.local_staff_auth.get(preferredStaffId)
      : db.local_staff_auth.toCollection().first(),
    db.device_settings.get('computer'),
  ])
  const comp = computerEntry?.value as ComputerConfig | undefined
  return {
    maker: {
      staffId: staffRec?.staff_id ?? preferredStaffId ?? 'local-staff',
      fullName: staffRec?.full_name ?? 'Staff',
      username: staffRec?.username ?? 'staff',
    },
    deviceId: preferredDeviceId ?? comp?.device_id ?? 'offline-device',
  }
}

async function saveShadowIfAbsent(
  db: ReturnType<typeof getHospitalDb>,
  table: AffectedRecordRef['table'],
  id: string,
  existing: Record<string, unknown> | undefined,
) {
  const key = `${table}:${id}`
  const already = await db.server_shadows.get(key)
  if (already) return
  if (existing && (existing.seq ?? 0) === 0) {
    const existingMark = await db.pending_marks.get(key)
    if (existingMark) return
  }
  await db.server_shadows.put({
    key,
    table,
    record_id: id,
    seq: typeof existing?.seq === 'number' ? existing.seq : 0,
    row: existing ? { ...existing } : null,
  })
}

async function findOrCreateBatchInTx(
  db: ReturnType<typeof getHospitalDb>,
  params: {
    clinicId: string
    productId: string
    batchId: string
    batchNumber: string | null
    expiryDate: string | null
    isNotKnown: boolean
    unitCost: number | null
    costUnitName: string | null
    costUnitSize: number | null
    staffId: string
    createdAt: string
    affected: AffectedRecordRef[]
  },
): Promise<string> {
  const normNum = params.isNotKnown
    ? null
    : normalizeBatchNumber(params.batchNumber)
  const normExp = params.isNotKnown ? null : params.expiryDate

  const productBatches = await db.batches
    .where('product_id')
    .equals(params.productId)
    .toArray()

  const existing = productBatches.find((b) => {
    if (params.isNotKnown) return Boolean(b.is_not_known)
    if (b.is_not_known) return false
    return (
      (normalizeBatchNumber(b.batch_number) ?? '') === (normNum ?? '') &&
      (b.expiry_date ?? '') === (normExp ?? '')
    )
  })

  if (existing) {
    if (
      params.unitCost !== null &&
      params.costUnitName !== null &&
      params.costUnitSize !== null
    ) {
      await saveShadowIfAbsent(
        db,
        'batches',
        existing.id,
        existing as unknown as Record<string, unknown>,
      )
      await db.batches.put({
        ...existing,
        unit_cost: params.unitCost,
        cost_unit_name: params.costUnitName,
        cost_unit_size: params.costUnitSize,
      })
      params.affected.push({ table: 'batches', id: existing.id })
    }
    return existing.id
  }

  const batchRec: BatchRecord = {
    id: params.batchId,
    clinic_id: params.clinicId,
    product_id: params.productId,
    batch_number: normNum,
    expiry_date: normExp,
    is_not_known: params.isNotKnown,
    unit_cost: params.isNotKnown ? null : params.unitCost,
    cost_unit_name: params.isNotKnown ? null : params.costUnitName,
    cost_unit_size: params.isNotKnown ? null : params.costUnitSize,
    created_by: params.staffId,
    created_at: params.createdAt,
    seq: 0,
  }
  await saveShadowIfAbsent(db, 'batches', batchRec.id, undefined)
  await db.batches.put(batchRec)
  params.affected.push({ table: 'batches', id: batchRec.id })
  return batchRec.id
}

async function finalizeStockOp(
  db: ReturnType<typeof getHospitalDb>,
  params: {
    type: StockOpType
    deviceId: string
    maker: OpMakerInfo
    createdAt: string
    payload: Record<string, unknown>
    affected: AffectedRecordRef[]
    dependsOnOpId?: string | null
    clearDraftScreen?: string
  },
): Promise<LocalOpRecord> {
  const opId = crypto.randomUUID()
  const localSeq = await allocateNextLocalOpSeq(db)
  const op: LocalOpRecord = {
    op_id: opId,
    type: params.type,
    device_id: params.deviceId,
    created_at: params.createdAt,
    local_seq: localSeq,
    payload: params.payload,
    maker_staff_id: params.maker.staffId,
    maker_name: params.maker.fullName,
    maker_username: params.maker.username,
    status: 'pending',
    seq: null,
    reason: null,
    detail: null,
    depends_on_op_id: params.dependsOnOpId ?? null,
    affected_records: params.affected,
    retry_after_pull: false,
    attempts: 0,
    sent_at: null,
  }
  await db.local_ops.put(op)
  for (const ref of params.affected) {
    await db.pending_marks.put({
      key: `${ref.table}:${ref.id}`,
      table: ref.table,
      record_id: ref.id,
      op_id: opId,
      status: 'waiting',
    })
  }
  if (params.clearDraftScreen) {
    await db.drafts.delete(`${params.maker.staffId}:${params.clearDraftScreen}`)
  }
  return op
}

export async function recordStockReceiveOp(
  input: ActorInput & { payload: StockReceivePayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.batches,
        db.stock_documents,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'delivery',
          doc_date: input.payload.doc_date,
          supplier: input.payload.supplier ?? null,
          supplier_invoice: input.payload.supplier_invoice ?? null,
          location: 'store',
          department: null,
          reason: null,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        const normalizedLines = []
        for (const line of input.payload.lines) {
          const detBatchId = computeBatchId(
            input.clinicId,
            line.product_id,
            line.batch_number,
            line.expiry_date,
            false,
          )
          const resolvedBatchId = await findOrCreateBatchInTx(db, {
            clinicId: input.clinicId,
            productId: line.product_id,
            batchId: line.batch_id || detBatchId,
            batchNumber: line.batch_number,
            expiryDate: line.expiry_date,
            isNotKnown: false,
            unitCost: line.unit_cost ?? null,
            costUnitName: line.cost_unit_name ?? null,
            costUnitSize: line.cost_unit_size ?? null,
            staffId: maker.staffId,
            createdAt,
            affected,
          })
          const mov: StockMovementRecord = {
            id: line.movement_id,
            clinic_id: input.clinicId,
            product_id: line.product_id,
            batch_id: resolvedBatchId,
            location: 'store',
            quantity: line.quantity,
            kind: 'delivery',
            document_id: doc.id,
            dispense_id: null,
            unit_cost: line.unit_cost ?? null,
            cost_unit_name: line.cost_unit_name ?? null,
            cost_unit_size: line.cost_unit_size ?? null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
          await db.stock_movements.put(mov)
          affected.push({ table: 'stock_movements', id: mov.id })
          normalizedLines.push({
            ...line,
            batch_id: resolvedBatchId,
            batch_number: normalizeBatchNumber(line.batch_number) ?? '',
          })
        }

        op = await finalizeStockOp(db, {
          type: 'stock.receive',
          deviceId,
          maker,
          createdAt,
          payload: { ...input.payload, lines: normalizedLines },
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockTransferOp(
  input: ActorInput & { payload: StockTransferPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()
  const fromLoc =
    input.payload.direction === 'to_pharmacy' ? 'store' : 'pharmacy'
  const toLoc = input.payload.direction === 'to_pharmacy' ? 'pharmacy' : 'store'

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.batches,
        db.stock_documents,
        db.stock_movements,
        db.stock_requests,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'transfer',
          doc_date: input.payload.doc_date,
          supplier: null,
          supplier_invoice: null,
          location: toLoc,
          department: null,
          reason: null,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        if (input.payload.request_id) {
          const existingReq = await db.stock_requests.get(
            input.payload.request_id,
          )
          if (existingReq && existingReq.status === 'open') {
            await saveShadowIfAbsent(
              db,
              'stock_requests',
              existingReq.id,
              existingReq as unknown as Record<string, unknown>,
            )
            await db.stock_requests.put({
              ...existingReq,
              status: 'sent',
              closed_by: maker.staffId,
              closed_at: createdAt,
              document_id: doc.id,
            })
            affected.push({ table: 'stock_requests', id: existingReq.id })
          }
        }

        for (const line of input.payload.lines) {
          let batchId = line.batch_id
          if (line.is_not_known) {
            batchId = await findOrCreateBatchInTx(db, {
              clinicId: input.clinicId,
              productId: line.product_id,
              batchId: line.batch_id,
              batchNumber: null,
              expiryDate: null,
              isNotKnown: true,
              unitCost: null,
              costUnitName: null,
              costUnitSize: null,
              staffId: maker.staffId,
              createdAt,
              affected,
            })
          }
          const outMov: StockMovementRecord = {
            id: line.out_movement_id,
            clinic_id: input.clinicId,
            product_id: line.product_id,
            batch_id: batchId,
            location: fromLoc,
            quantity: -line.quantity,
            kind: 'transfer',
            document_id: doc.id,
            dispense_id: null,
            note: input.payload.note ?? null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          const inMov: StockMovementRecord = {
            id: line.in_movement_id,
            clinic_id: input.clinicId,
            product_id: line.product_id,
            batch_id: batchId,
            location: toLoc,
            quantity: line.quantity,
            kind: 'transfer',
            document_id: doc.id,
            dispense_id: null,
            note: input.payload.note ?? null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_movements', outMov.id, undefined)
          await saveShadowIfAbsent(db, 'stock_movements', inMov.id, undefined)
          await db.stock_movements.bulkPut([outMov, inMov])
          affected.push(
            { table: 'stock_movements', id: outMov.id },
            { table: 'stock_movements', id: inMov.id },
          )
        }

        op = await finalizeStockOp(db, {
          type: 'stock.transfer',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockGiveOp(
  input: ActorInput & { payload: StockGivePayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.batches,
        db.stock_documents,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'given',
          doc_date: input.payload.doc_date,
          supplier: null,
          supplier_invoice: null,
          location: 'store',
          department: input.payload.department,
          taken_by: input.payload.taken_by ?? null,
          reason: null,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        for (const line of input.payload.lines) {
          let batchId = line.batch_id
          if (line.is_not_known) {
            batchId = await findOrCreateBatchInTx(db, {
              clinicId: input.clinicId,
              productId: line.product_id,
              batchId: line.batch_id,
              batchNumber: null,
              expiryDate: null,
              isNotKnown: true,
              unitCost: null,
              costUnitName: null,
              costUnitSize: null,
              staffId: maker.staffId,
              createdAt,
              affected,
            })
          }
          const mov: StockMovementRecord = {
            id: line.movement_id,
            clinic_id: input.clinicId,
            product_id: line.product_id,
            batch_id: batchId,
            location: 'store',
            quantity: -line.quantity,
            kind: 'given',
            document_id: doc.id,
            dispense_id: null,
            department: input.payload.department,
            note: input.payload.note ?? null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
          await db.stock_movements.put(mov)
          affected.push({ table: 'stock_movements', id: mov.id })
        }

        op = await finalizeStockOp(db, {
          type: 'stock.give',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockRemoveOp(
  input: ActorInput & { payload: StockRemovePayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.stock_documents,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'removed',
          doc_date: input.payload.doc_date,
          supplier: null,
          supplier_invoice: null,
          location: input.payload.location,
          department: null,
          reason: input.payload.reason,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        const mov: StockMovementRecord = {
          id: input.payload.movement_id,
          clinic_id: input.clinicId,
          product_id: input.payload.product_id,
          batch_id: input.payload.batch_id,
          location: input.payload.location,
          quantity: -input.payload.quantity,
          kind: 'removed',
          document_id: doc.id,
          dispense_id: null,
          reason: input.payload.reason,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
        await db.stock_movements.put(mov)
        affected.push({ table: 'stock_movements', id: mov.id })

        op = await finalizeStockOp(db, {
          type: 'stock.remove',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockCountOp(
  input: ActorInput & { payload: StockCountPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.staff,
        db.batches,
        db.stock_documents,
        db.stock_count_lines,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const staffRow = await db.staff.get(maker.staffId)
        const selfCounted = Boolean(
          (input.payload.location === 'store' &&
            staffRow?.roles.includes('storekeeper')) ||
          (input.payload.location === 'pharmacy' &&
            staffRow?.roles.includes('pharmacist')),
        )
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'count',
          doc_date: input.payload.doc_date,
          supplier: null,
          supplier_invoice: null,
          location: input.payload.location,
          department: null,
          self_counted: selfCounted,
          reason: null,
          note: input.payload.note ?? null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        const normalizedLines = []
        for (const line of input.payload.lines) {
          const resolvedBatchId = await findOrCreateBatchInTx(db, {
            clinicId: input.clinicId,
            productId: line.product_id,
            batchId: line.batch_id,
            batchNumber: line.batch_number ?? null,
            expiryDate: line.expiry_date ?? null,
            isNotKnown: line.is_not_known,
            unitCost: null,
            costUnitName: null,
            costUnitSize: null,
            staffId: maker.staffId,
            createdAt,
            affected,
          })
          const lineId = line.line_id ?? line.movement_id
          const countLine: StockCountLineRecord = {
            id: lineId,
            clinic_id: input.clinicId,
            document_id: doc.id,
            product_id: line.product_id,
            batch_id: resolvedBatchId,
            location: input.payload.location,
            expected_quantity: line.expected_quantity,
            first_counted_quantity:
              line.first_counted_quantity ?? line.counted_quantity,
            counted_quantity: line.counted_quantity,
            reason: line.reason ?? null,
            self_counted: selfCounted,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_count_lines', lineId, undefined)
          await db.stock_count_lines.put(countLine)
          affected.push({ table: 'stock_count_lines', id: lineId })

          const diff = line.counted_quantity - line.expected_quantity
          if (diff !== 0) {
            const mov: StockMovementRecord = {
              id: line.movement_id,
              clinic_id: input.clinicId,
              product_id: line.product_id,
              batch_id: resolvedBatchId,
              location: input.payload.location,
              quantity: diff,
              kind: 'count',
              document_id: doc.id,
              dispense_id: null,
              note: input.payload.note ?? null,
              created_by: maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
            await db.stock_movements.put(mov)
            affected.push({ table: 'stock_movements', id: mov.id })
          }
          normalizedLines.push({ ...line, batch_id: resolvedBatchId })
        }

        op = await finalizeStockOp(db, {
          type: 'stock.count',
          deviceId,
          maker,
          createdAt,
          payload: { ...input.payload, lines: normalizedLines },
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockOpeningOp(
  input: ActorInput & {
    payload: StockOpeningPayload
    clearDraftRow?: { screen: string; rowId: string }
  },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.batches,
        db.stock_documents,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const resolvedBatchId = await findOrCreateBatchInTx(db, {
          clinicId: input.clinicId,
          productId: input.payload.product_id,
          batchId: input.payload.batch_id,
          batchNumber: input.payload.batch_number ?? null,
          expiryDate: input.payload.expiry_date,
          isNotKnown: false,
          unitCost: null,
          costUnitName: null,
          costUnitSize: null,
          staffId: maker.staffId,
          createdAt,
          affected,
        })

        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'opening',
          doc_date: input.payload.doc_date,
          supplier: null,
          supplier_invoice: null,
          location: null,
          department: null,
          reason: null,
          note: null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        for (const qrow of input.payload.quantities) {
          if (qrow.quantity > 0) {
            const mov: StockMovementRecord = {
              id: qrow.movement_id,
              clinic_id: input.clinicId,
              product_id: input.payload.product_id,
              batch_id: resolvedBatchId,
              location: qrow.location,
              quantity: qrow.quantity,
              kind: 'opening',
              document_id: doc.id,
              dispense_id: null,
              created_by: maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
            await db.stock_movements.put(mov)
            affected.push({ table: 'stock_movements', id: mov.id })
          }
        }

        op = await finalizeStockOp(db, {
          type: 'stock.opening',
          deviceId,
          maker,
          createdAt,
          payload: { ...input.payload, batch_id: resolvedBatchId },
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordDispenseOp(
  input: ActorInput & { payload: DispenseRecordPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()
  const givenAt = input.payload.given_at ?? createdAt

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.visits,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.batches,
        db.stock_movements,
        db.visit_totals,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []

        // 1. Optional new drug items (for emergency or admitted visits)
        const itemProductById = new Map<string, string>()
        for (const rawItem of input.payload.items ?? []) {
          const billItem: BillItemRecord = {
            id: rawItem.id,
            clinic_id: input.clinicId,
            visit_id: input.payload.visit_id,
            kind: rawItem.kind,
            service_id: rawItem.service_id,
            product_id: rawItem.product_id,
            name: rawItem.name,
            unit_name: rawItem.unit_name,
            unit_size: rawItem.unit_size,
            quantity: rawItem.quantity,
            unit_price: rawItem.unit_price,
            amount: rawItem.amount,
            given_at: rawItem.given_at ?? givenAt,
            takes_back_item_id: null,
            cancelled_at: null,
            cancelled_by: null,
            cancel_reason: null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'bill_items', billItem.id, undefined)
          await db.bill_items.put(billItem)
          affected.push({ table: 'bill_items', id: billItem.id })
          if (billItem.product_id) {
            itemProductById.set(billItem.id, billItem.product_id)
          }
        }

        // 2. Dispenses + negative pharmacy stock movements
        const normalizedDispenses = []
        for (const line of input.payload.dispenses) {
          let productId = itemProductById.get(line.bill_item_id) ?? ''
          if (!productId) {
            const existingItem = await db.bill_items.get(line.bill_item_id)
            productId = existingItem?.product_id ?? ''
          }
          if (!productId) {
            throw new Error('bill_item_not_found_local')
          }

          const disp: DispenseRecord = {
            id: line.id,
            clinic_id: input.clinicId,
            visit_id: input.payload.visit_id,
            bill_item_id: line.bill_item_id,
            quantity: line.quantity,
            kind: 'dispense',
            given_at: givenAt,
            reason: null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'dispenses', disp.id, undefined)
          await db.dispenses.put(disp)
          affected.push({ table: 'dispenses', id: disp.id })

          const normalizedBatches = []
          for (const b of line.batches) {
            let batchId = b.batch_id
            if (b.is_not_known) {
              batchId = await findOrCreateBatchInTx(db, {
                clinicId: input.clinicId,
                productId,
                batchId: b.batch_id,
                batchNumber: null,
                expiryDate: null,
                isNotKnown: true,
                unitCost: null,
                costUnitName: null,
                costUnitSize: null,
                staffId: maker.staffId,
                createdAt,
                affected,
              })
            }
            const mov: StockMovementRecord = {
              id: b.movement_id,
              clinic_id: input.clinicId,
              product_id: productId,
              batch_id: batchId,
              location: 'pharmacy',
              quantity: -b.quantity,
              kind: 'dispense',
              document_id: null,
              dispense_id: disp.id,
              created_by: maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
            await db.stock_movements.put(mov)
            affected.push({ table: 'stock_movements', id: mov.id })
            normalizedBatches.push({ ...b, batch_id: batchId })
          }
          normalizedDispenses.push({ ...line, batches: normalizedBatches })
        }

        const visitMark = await db.pending_marks.get(
          `visits:${input.payload.visit_id}`,
        )
        let dependsOnOpId: string | null = null
        if (visitMark) {
          const visitOp = await db.local_ops.get(visitMark.op_id)
          if (
            visitOp &&
            (visitOp.status === 'pending' || visitOp.status === 'rejected')
          ) {
            dependsOnOpId = visitOp.op_id
          }
        }

        op = await finalizeStockOp(db, {
          type: 'dispense.record',
          deviceId,
          maker,
          createdAt,
          dependsOnOpId,
          payload: {
            ...input.payload,
            given_at: givenAt,
            dispenses: normalizedDispenses,
          },
          affected,
          clearDraftScreen: input.clearDraftScreen,
        })

        await recomputeVisitTotalsInTx(db, [input.payload.visit_id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordDispenseReturnOp(
  input: ActorInput & { payload: DispenseReturnPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.visits,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.stock_documents,
        db.stock_movements,
        db.visit_totals,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const item = await db.bill_items.get(input.payload.bill_item_id)
        if (!item || !item.product_id) {
          throw new Error('bill_item_not_found_local')
        }

        const disp: DispenseRecord = {
          id: input.payload.id,
          clinic_id: input.clinicId,
          visit_id: input.payload.visit_id,
          bill_item_id: input.payload.bill_item_id,
          quantity: input.payload.quantity,
          kind: 'return',
          given_at: createdAt,
          reason: input.payload.reason,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'dispenses', disp.id, undefined)
        await db.dispenses.put(disp)
        affected.push({ table: 'dispenses', id: disp.id })

        if (!input.payload.reusable && input.payload.removed_document_id) {
          const doc: StockDocumentRecord = {
            id: input.payload.removed_document_id,
            clinic_id: input.clinicId,
            kind: 'removed',
            doc_date: createdAt.slice(0, 10),
            supplier: null,
            supplier_invoice: null,
            location: 'pharmacy',
            department: null,
            reason: 'damaged',
            note: input.payload.reason,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
          await db.stock_documents.put(doc)
          affected.push({ table: 'stock_documents', id: doc.id })
        }

        for (const b of input.payload.batches) {
          const retMov: StockMovementRecord = {
            id: b.movement_id,
            clinic_id: input.clinicId,
            product_id: item.product_id,
            batch_id: b.batch_id,
            location: 'pharmacy',
            quantity: b.quantity,
            kind: 'return',
            document_id: null,
            dispense_id: disp.id,
            note: input.payload.reason,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_movements', retMov.id, undefined)
          await db.stock_movements.put(retMov)
          affected.push({ table: 'stock_movements', id: retMov.id })

          if (
            !input.payload.reusable &&
            b.removed_movement_id &&
            input.payload.removed_document_id
          ) {
            const remMov: StockMovementRecord = {
              id: b.removed_movement_id,
              clinic_id: input.clinicId,
              product_id: item.product_id,
              batch_id: b.batch_id,
              location: 'pharmacy',
              quantity: -b.quantity,
              kind: 'removed',
              document_id: input.payload.removed_document_id,
              dispense_id: disp.id,
              reason: 'damaged',
              note: input.payload.reason,
              created_by: maker.staffId,
              created_at: createdAt,
              seq: 0,
            }
            await saveShadowIfAbsent(
              db,
              'stock_movements',
              remMov.id,
              undefined,
            )
            await db.stock_movements.put(remMov)
            affected.push({ table: 'stock_movements', id: remMov.id })
          }
        }

        op = await finalizeStockOp(db, {
          type: 'dispense.return',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
        })

        await recomputeVisitTotalsInTx(db, [input.payload.visit_id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordBillTakeOffReturnOp(
  input: ActorInput & { payload: BillTakeOffReturnPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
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
      ],
      async () => {
        const orig = await db.bill_items.get(input.payload.takes_back_item_id)
        if (!orig) throw new Error('bill_item_not_found_local')
        const qty = Math.abs(input.payload.quantity)
        const negAmount =
          orig.unit_price === null ? null : -(qty * orig.unit_price)
        const negItem: BillItemRecord = {
          id: input.payload.id,
          clinic_id: input.clinicId,
          visit_id: input.payload.visit_id,
          kind: orig.kind,
          service_id: orig.service_id,
          product_id: orig.product_id,
          name: orig.name,
          unit_name: orig.unit_name,
          unit_size: orig.unit_size,
          quantity: -qty,
          unit_price: orig.unit_price,
          amount: negAmount,
          given_at: input.payload.given_at ?? orig.given_at ?? orig.created_at,
          takes_back_item_id: orig.id,
          cancelled_at: null,
          cancelled_by: null,
          cancel_reason: null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'bill_items', negItem.id, undefined)
        await db.bill_items.put(negItem)

        op = await finalizeStockOp(db, {
          type: 'bill.take_off_return',
          deviceId,
          maker,
          createdAt,
          payload: {
            ...input.payload,
            given_at: negItem.given_at,
          },
          affected: [{ table: 'bill_items', id: negItem.id }],
        })

        await recomputeVisitTotalsInTx(db, [input.payload.visit_id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

/**
 * Opens an emergency visit for a Pharmacist (or Cashier).
 * When creating an unknown patient, sends BOTH placeholder patient and visit in ONE visit.open op.
 */
export async function recordStockCheckOp(input: {
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  targetKind:
    'delivery' | 'fix_delivery' | 'transfer' | 'count' | 'remove' | 'return'
  targetId: string
  verdict: 'ok' | 'problem'
  remark?: string | null
}): Promise<StockCheckRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const trimmedRemark = input.remark?.trim() || null
  if (input.verdict === 'problem' && !trimmedRemark) {
    throw new Error('reason_required')
  }
  const checkRow: StockCheckRecord = {
    id,
    clinic_id: input.clinicId,
    target_kind: input.targetKind,
    target_id: input.targetId,
    verdict: input.verdict,
    remark: trimmedRemark,
    checked_by: maker.staffId,
    checked_at: nowIso,
    created_by: maker.staffId,
    created_at: nowIso,
    seq: 0,
  }
  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.stock_checks,
        db.stock_documents,
        db.dispenses,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const authorId =
          input.targetKind === 'return'
            ? (await db.dispenses.get(input.targetId))?.created_by
            : (await db.stock_documents.get(input.targetId))?.created_by
        if (!authorId) throw new Error('document_not_found')
        if (authorId === maker.staffId) {
          throw new Error('own_work_forbidden')
        }
        await saveShadowIfAbsent(db, 'stock_checks', id, undefined)
        await db.stock_checks.put(checkRow)
        await finalizeStockOp(db, {
          type: 'stock.check',
          deviceId,
          maker,
          createdAt: nowIso,
          payload: {
            id,
            target_kind: input.targetKind,
            target_id: input.targetId,
            verdict: input.verdict,
            remark: trimmedRemark,
          },
          affected: [{ table: 'stock_checks', id }],
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return checkRow
}

export async function confirmStockTransferOp(input: {
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  documentId: string
  note?: string | null
  lines: Array<{
    productId: string
    batchId: string
    sentQuantity: number
    arrivedQuantity: number
  }>
}): Promise<{ alreadyConfirmed: boolean; totalDiff: number }> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const nowIso = new Date().toISOString()
  let alreadyConfirmed = false
  let totalDiff = 0
  const payloadLines = input.lines.map((l) => {
    const diff = l.arrivedQuantity - l.sentQuantity
    totalDiff += diff
    return {
      product_id: l.productId,
      batch_id: l.batchId,
      sent_quantity: l.sentQuantity,
      arrived_quantity: l.arrivedQuantity,
      out_movement_id: diff !== 0 ? crypto.randomUUID() : null,
      in_movement_id: diff !== 0 ? crypto.randomUUID() : null,
    }
  })

  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.stock_documents,
        db.stock_movements,
        db.issues,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const doc = await db.stock_documents.get(input.documentId)
        if (!doc) throw new Error('document_not_found')
        if (doc.created_by === maker.staffId) {
          throw new Error('own_transfer_forbidden')
        }
        const affected: AffectedRecordRef[] = []
        if (doc.transfer_confirmed_at) {
          alreadyConfirmed = true
          const issueId = crypto.randomUUID()
          await saveShadowIfAbsent(db, 'issues', issueId, undefined)
          await db.issues.put({
            id: issueId,
            clinic_id: input.clinicId,
            kind: 'transfer_confirmed_twice',
            record_id: doc.id,
            details: {
              document_id: doc.id,
              first_confirmed_by: doc.transfer_confirmed_by,
              second_confirmed_by: maker.staffId,
            },
            resolved_at: null,
            resolved_by: null,
            created_by: maker.staffId,
            created_at: nowIso,
            seq: 0,
          })
          affected.push({ table: 'issues', id: issueId })
        } else {
          await saveShadowIfAbsent(
            db,
            'stock_documents',
            doc.id,
            doc as unknown as Record<string, unknown>,
          )
          await db.stock_documents.update(doc.id, {
            transfer_confirmed_by: maker.staffId,
            transfer_confirmed_at: nowIso,
            transfer_confirmed_note: input.note?.trim() || null,
            transfer_confirm_diff: totalDiff,
          })
          affected.push({ table: 'stock_documents', id: doc.id })

          for (const pl of payloadLines) {
            const diff = pl.arrived_quantity - pl.sent_quantity
            if (diff === 0 || !pl.out_movement_id || !pl.in_movement_id) {
              continue
            }
            const storeMov: StockMovementRecord = {
              id: pl.out_movement_id,
              clinic_id: input.clinicId,
              product_id: pl.product_id,
              batch_id: pl.batch_id,
              location: 'store',
              quantity: -diff,
              kind: 'transfer',
              document_id: doc.id,
              dispense_id: null,
              note: input.note?.trim() || null,
              created_by: maker.staffId,
              created_at: nowIso,
              seq: 0,
            }
            const pharmMov: StockMovementRecord = {
              id: pl.in_movement_id,
              clinic_id: input.clinicId,
              product_id: pl.product_id,
              batch_id: pl.batch_id,
              location: 'pharmacy',
              quantity: diff,
              kind: 'transfer',
              document_id: doc.id,
              dispense_id: null,
              note: input.note?.trim() || null,
              created_by: maker.staffId,
              created_at: nowIso,
              seq: 0,
            }
            await saveShadowIfAbsent(
              db,
              'stock_movements',
              storeMov.id,
              undefined,
            )
            await db.stock_movements.put(storeMov)
            await saveShadowIfAbsent(
              db,
              'stock_movements',
              pharmMov.id,
              undefined,
            )
            await db.stock_movements.put(pharmMov)
            affected.push({ table: 'stock_movements', id: storeMov.id })
            affected.push({ table: 'stock_movements', id: pharmMov.id })
          }
        }

        await finalizeStockOp(db, {
          type: 'stock.confirm_transfer',
          deviceId,
          maker,
          createdAt: nowIso,
          payload: {
            document_id: input.documentId,
            note: input.note?.trim() || null,
            lines: payloadLines,
          },
          affected,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return { alreadyConfirmed, totalDiff }
}

export async function closePharmacyShiftOp(params: {
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  periodFrom: string | null
  note?: string | null
}): Promise<{ shift: import('@/db/types').PharmacyShiftRecord }> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    params.staffId,
    params.deviceId,
  )
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const shift: import('@/db/types').PharmacyShiftRecord = {
    id,
    clinic_id: params.clinicId,
    pharmacist_id: maker.staffId,
    device_id: deviceId,
    period_from: params.periodFrom,
    closed_at: nowIso,
    note: params.note?.trim() || null,
    created_by: maker.staffId,
    created_at: nowIso,
    seq: 0,
  }
  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.pharmacy_shifts,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        await saveShadowIfAbsent(db, 'pharmacy_shifts', id, undefined)
        await db.pharmacy_shifts.put(shift)
        await finalizeStockOp(db, {
          type: 'pharmacy.close_shift',
          deviceId,
          maker,
          createdAt: nowIso,
          payload: {
            id,
            period_from: params.periodFrom,
            closed_at: nowIso,
            note: params.note?.trim() || null,
          },
          affected: [{ table: 'pharmacy_shifts', id }],
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return { shift }
}

export async function openEmergencyVisitOp(
  input: ActorInput & {
    existingPatientId?: string | null
    unknownLabel?: string
    sex?: 'male' | 'female' | 'unknown'
  },
): Promise<{ visitId: string; patientId: string }> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()
  const visitId = crypto.randomUUID()
  let patientId = input.existingPatientId ?? ''

  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.patients,
        db.visits,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.visit_totals,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const resEntry = await db.device_settings.get('reserved_numbers')
        const reserved = (resEntry?.value as
          ReservedNumbersState | undefined) ?? { patient: [], visit: [] }
        const nextVisitNum = reserved.visit.shift()
        if (nextVisitNum === undefined) {
          throw new Error('no_reserved_visit_numbers')
        }

        const affected: AffectedRecordRef[] = []
        let inlinePatientPayload: Record<string, unknown> | null = null

        if (!patientId) {
          const nextPatNum = reserved.patient.shift()
          if (nextPatNum === undefined) {
            throw new Error('no_reserved_patient_numbers')
          }
          patientId = crypto.randomUUID()
          const patientNumber = formatPatientNumber(nextPatNum)
          const fullName = input.unknownLabel?.trim() || 'Unknown patient'
          const patRec: PatientRecord = {
            id: patientId,
            clinic_id: input.clinicId,
            patient_number: patientNumber,
            full_name: fullName,
            phone: null,
            sex: input.sex ?? 'unknown',
            birth_date: null,
            birth_date_is_estimated: false,
            is_unknown_patient: true,
            address: null,
            next_of_kin: null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          patRec.search_tokens = buildPatientSearchTokens(patRec)
          await saveShadowIfAbsent(db, 'patients', patRec.id, undefined)
          await db.patients.put(patRec)
          affected.push({ table: 'patients', id: patRec.id })
          inlinePatientPayload = {
            id: patRec.id,
            patient_number: patRec.patient_number,
            full_name: patRec.full_name,
            phone: null,
            sex: patRec.sex,
            birth_date: null,
            birth_date_is_estimated: false,
            is_unknown_patient: true,
          }
        }

        await db.device_settings.put({
          key: 'reserved_numbers',
          value: reserved,
        })

        const visitRec: VisitRecord = {
          id: visitId,
          clinic_id: input.clinicId,
          patient_id: patientId,
          visit_number: formatVisitNumber(nextVisitNum),
          opened_at: createdAt,
          is_walk_in: false,
          buyer_name: null,
          is_emergency: true,
          admitted_at: null,
          room_charge_rule: null,
          discharged_at: null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'visits', visitRec.id, undefined)
        await db.visits.put(visitRec)
        affected.push({ table: 'visits', id: visitRec.id })

        const opId = crypto.randomUUID()
        const localSeq = await allocateNextLocalOpSeq(db)
        const op: LocalOpRecord = {
          op_id: opId,
          type: 'visit.open',
          device_id: deviceId,
          created_at: createdAt,
          local_seq: localSeq,
          payload: {
            id: visitRec.id,
            patient_id: visitRec.patient_id,
            visit_number: visitRec.visit_number,
            opened_at: visitRec.opened_at,
            is_walk_in: false,
            buyer_name: null,
            is_emergency: true,
            items: [],
            ...(inlinePatientPayload ? { patient: inlinePatientPayload } : {}),
          },
          maker_staff_id: maker.staffId,
          maker_name: maker.fullName,
          maker_username: maker.username,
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
        await db.local_ops.put(op)
        for (const ref of affected) {
          await db.pending_marks.put({
            key: `${ref.table}:${ref.id}`,
            table: ref.table,
            record_id: ref.id,
            op_id: opId,
            status: 'waiting',
          })
        }

        await recomputeVisitTotalsInTx(db, [visitId])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => {
    notifyHospitalDbChanged(code)
  }, 0)
  return { visitId, patientId }
}

export async function requestStockOp(
  input: ActorInput & { payload: StockRequestPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.stock_requests,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
        db.drafts,
      ],
      async () => {
        const req: StockRequestRecord = {
          id: input.payload.id,
          clinic_id: input.clinicId,
          asked_by: maker.staffId,
          asked_at: createdAt,
          lines: input.payload.lines,
          note: input.payload.note ?? null,
          status: 'open',
          closed_by: null,
          closed_at: null,
          reason: null,
          document_id: null,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_requests', req.id, undefined)
        await db.stock_requests.put(req)
        op = await finalizeStockOp(db, {
          type: 'stock.request',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected: [{ table: 'stock_requests', id: req.id }],
          clearDraftScreen: input.clearDraftScreen,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function closeStockRequestOp(
  input: ActorInput & { payload: StockCloseRequestPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.stock_requests,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const existing = await db.stock_requests.get(input.payload.request_id)
        if (existing && existing.status === 'open') {
          await saveShadowIfAbsent(
            db,
            'stock_requests',
            existing.id,
            existing as unknown as Record<string, unknown>,
          )
          await db.stock_requests.put({
            ...existing,
            status: 'closed',
            closed_by: maker.staffId,
            closed_at: createdAt,
            reason: input.payload.reason,
          })
          affected.push({ table: 'stock_requests', id: existing.id })
        }
        op = await finalizeStockOp(db, {
          type: 'stock.close_request',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function recordStockFixDeliveryOp(
  input: ActorInput & { payload: StockFixDeliveryPayload },
): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.batches,
        db.stock_documents,
        db.stock_movements,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        const orig = await db.stock_documents.get(
          input.payload.fixes_document_id,
        )
        const doc: StockDocumentRecord = {
          id: input.payload.document_id,
          clinic_id: input.clinicId,
          kind: 'fix_delivery',
          doc_date: input.payload.doc_date,
          supplier: orig?.supplier ?? null,
          supplier_invoice: orig?.supplier_invoice ?? null,
          location: 'store',
          department: null,
          reason: null,
          fixes_document_id: input.payload.fixes_document_id,
          note: input.payload.note,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'stock_documents', doc.id, undefined)
        await db.stock_documents.put(doc)
        affected.push({ table: 'stock_documents', id: doc.id })

        const normalizedLines = []
        for (const line of input.payload.lines) {
          const delta = line.right_quantity - line.expected_quantity
          if (delta === 0) continue
          const detBatchId = computeBatchId(
            input.clinicId,
            line.product_id,
            line.batch_number ?? null,
            line.expiry_date ?? null,
            false,
          )
          const resolvedBatchId = await findOrCreateBatchInTx(db, {
            clinicId: input.clinicId,
            productId: line.product_id,
            batchId: line.batch_id || detBatchId,
            batchNumber: line.batch_number ?? null,
            expiryDate: line.expiry_date ?? null,
            isNotKnown: false,
            unitCost: line.unit_cost ?? null,
            costUnitName: line.cost_unit_name ?? null,
            costUnitSize: line.cost_unit_size ?? null,
            staffId: maker.staffId,
            createdAt,
            affected,
          })
          const mov: StockMovementRecord = {
            id: line.movement_id,
            clinic_id: input.clinicId,
            product_id: line.product_id,
            batch_id: resolvedBatchId,
            location: 'store',
            quantity: delta,
            kind: 'fix_delivery',
            document_id: doc.id,
            dispense_id: null,
            unit_cost: line.unit_cost ?? null,
            cost_unit_name: line.cost_unit_name ?? null,
            cost_unit_size: line.cost_unit_size ?? null,
            note: input.payload.note,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'stock_movements', mov.id, undefined)
          await db.stock_movements.put(mov)
          affected.push({ table: 'stock_movements', id: mov.id })
          normalizedLines.push({
            ...line,
            batch_id: resolvedBatchId,
            batch_number: normalizeBatchNumber(line.batch_number ?? null),
          })
        }

        op = await finalizeStockOp(db, {
          type: 'stock.fix_delivery',
          deviceId,
          maker,
          createdAt,
          payload: { ...input.payload, lines: normalizedLines },
          affected,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function addProductOp(
  input: ActorInput & { payload: ProductAddPayload },
): Promise<{
  op: LocalOpRecord
  product: ProductRecord
  units: ProductUnitRecord[]
}> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const { maker, deviceId } = await resolveActor(
    code,
    input.staffId,
    input.deviceId,
  )
  const createdAt = input.createdAt ?? new Date().toISOString()

  const product: ProductRecord = {
    id: input.payload.id,
    clinic_id: input.clinicId,
    name: input.payload.name,
    strength: input.payload.strength ?? null,
    form: input.payload.form ?? null,
    category: input.payload.category || 'Medicine',
    smallest_unit_name: input.payload.smallest_unit_name,
    low_stock_level: 0,
    active: true,
    created_by: maker.staffId,
    created_at: createdAt,
    seq: 0,
  }
  const units: ProductUnitRecord[] = [
    {
      id: input.payload.smallest_unit_id,
      clinic_id: input.clinicId,
      product_id: product.id,
      name: input.payload.smallest_unit_name,
      size: 1,
      selling_price: null,
      active: true,
      created_by: maker.staffId,
      created_at: createdAt,
      seq: 0,
    },
  ]
  if (
    input.payload.pack_unit_id &&
    input.payload.pack_name &&
    input.payload.pack_size &&
    input.payload.pack_size > 1
  ) {
    units.push({
      id: input.payload.pack_unit_id,
      clinic_id: input.clinicId,
      product_id: product.id,
      name: input.payload.pack_name,
      size: input.payload.pack_size,
      selling_price: null,
      active: true,
      created_by: maker.staffId,
      created_at: createdAt,
      seq: 0,
    })
  }

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.products,
        db.product_units,
        db.product_barcodes,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const affected: AffectedRecordRef[] = []
        await saveShadowIfAbsent(db, 'products', product.id, undefined)
        await db.products.put(product)
        affected.push({ table: 'products', id: product.id })

        for (const u of units) {
          await saveShadowIfAbsent(db, 'product_units', u.id, undefined)
          await db.product_units.put(u)
          affected.push({ table: 'product_units', id: u.id })
        }

        if (input.payload.barcode_id && input.payload.barcode_code) {
          const bc: ProductBarcodeRecord = {
            id: input.payload.barcode_id,
            clinic_id: input.clinicId,
            product_id: product.id,
            unit_id:
              input.payload.barcode_unit_id ??
              input.payload.pack_unit_id ??
              input.payload.smallest_unit_id,
            code: input.payload.barcode_code,
            active: true,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'product_barcodes', bc.id, undefined)
          await db.product_barcodes.put(bc)
          affected.push({ table: 'product_barcodes', id: bc.id })
        }

        op = await finalizeStockOp(db, {
          type: 'product.add',
          deviceId,
          maker,
          createdAt,
          payload: input.payload as unknown as Record<string, unknown>,
          affected,
        })
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return { op, product, units }
}
