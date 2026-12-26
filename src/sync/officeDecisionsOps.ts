import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type {
  ComputerConfig,
  LocalOpRecord,
  PriceListItem,
  PriceListRecord,
  StaffRequestRecord,
} from '@/db/types'
import { staffStateAfterUndo } from '@/rules/staffRequests'
import { allocateNextLocalOpSeq, type OpMakerInfo } from '@/sync/localApply'
import { beginLocalSave, endLocalSave } from '@/sync/pwa'

async function resolveContext(
  hospitalCode: string,
  staffId?: string,
  deviceId?: string,
  maker?: OpMakerInfo,
) {
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  const [staffRec, compEntry] = await Promise.all([
    staffId
      ? db.local_staff_auth.get(staffId)
      : db.local_staff_auth.toCollection().first(),
    deviceId ? Promise.resolve(null) : db.device_settings.get('computer'),
  ])
  const comp = compEntry?.value as ComputerConfig | undefined
  return {
    db,
    maker: maker ?? {
      staffId: staffRec?.staff_id ?? staffId ?? 'local-staff',
      username: staffRec?.username ?? 'staff',
      fullName: staffRec?.full_name ?? 'Staff',
    },
    deviceId: deviceId || comp?.device_id || 'local-device',
  }
}

async function enqueueOfficeOp(params: {
  hospitalCode: string
  clinicId: string
  type: string
  payload: Record<string, unknown>
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
  onApply: (
    db: ReturnType<typeof getHospitalDb>,
    nowIso: string,
    maker: OpMakerInfo,
  ) => Promise<Array<{ table: string; id: string }>>
}): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const { db, maker, deviceId } = await resolveContext(
    code,
    params.staffId,
    params.deviceId,
    params.maker,
  )
  const opId = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  let createdOp!: LocalOpRecord
  let affected: Array<{ table: string; id: string }> = []

  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.price_lists,
        db.staff_requests,
        db.services,
        db.product_units,
        db.clinics,
        db.staff,
        db.local_ops,
        db.device_settings,
      ],
      async () => {
        const localSeq = await allocateNextLocalOpSeq(db)
        affected = await params.onApply(db, nowIso, maker)
        createdOp = {
          op_id: opId,
          local_seq: localSeq,
          type: params.type,
          payload: params.payload,
          device_id: deviceId,
          created_at: nowIso,
          maker_staff_id: maker.staffId,
          maker_username: maker.username,
          maker_name: maker.fullName,
          status: 'pending',
          seq: null,
          reason: null,
          detail: null,
          depends_on_op_id: null,
          retry_after_pull: false,
          attempts: 0,
          sent_at: null,
          affected_records: affected.map((a) => ({
            table: a.table as never,
            id: a.id,
          })),
        }
        await db.local_ops.put(createdOp)
      },
    )
    notifyHospitalDbChanged(code)
    return createdOp
  } finally {
    endLocalSave()
  }
}

export async function enterPriceListOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
  kind?: 'prices' | 'cash_receiver'
  items: PriceListItem[]
  note?: string | null
  isSoloOffice?: boolean
}): Promise<{ id: string; op: LocalOpRecord }> {
  const id = crypto.randomUUID()
  const kind = params.kind ?? 'prices'
  const firstOnly =
    kind === 'prices' && params.items.every((i) => i.old_price == null)
  const op = await enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'price_list.enter',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: {
      id,
      kind,
      items: params.items,
      note: params.note?.trim() || null,
    },
    onApply: async (db, nowIso, maker) => {
      const status = firstOnly
        ? 'confirmed'
        : params.isSoloOffice
          ? 'one_person'
          : 'waiting'
      const rec: PriceListRecord = {
        id,
        clinic_id: params.clinicId,
        kind,
        status,
        items: params.items,
        note: params.note?.trim() || null,
        entered_by: maker.staffId,
        entered_at: nowIso,
        decided_by: status === 'waiting' ? null : maker.staffId,
        decided_at: status === 'waiting' ? null : nowIso,
        decision_reason: null,
        created_by: maker.staffId,
        created_at: nowIso,
        seq: 0,
      }
      await db.price_lists.put(rec)
      if (status !== 'waiting') {
        await applyPriceItemsLocally(db, params.items)
      }
      return [{ table: 'price_lists', id }]
    },
  })
  return { id, op }
}

async function applyPriceItemsLocally(
  db: ReturnType<typeof getHospitalDb>,
  items: readonly PriceListItem[],
): Promise<void> {
  for (const item of items) {
    if (item.target_type === 'service' && item.target_id) {
      await db.services.update(item.target_id, {
        price: item.new_price ?? null,
      })
    } else if (item.target_type === 'product_unit' && item.target_id) {
      await db.product_units.update(item.target_id, {
        selling_price: item.new_price ?? null,
        ...(item.new_size ? { size: item.new_size } : {}),
      })
    } else if (item.target_type === 'cash_receiver' && item.new_value) {
      const val = item.new_value as {
        enabled?: boolean
        receiver?: 'accountant' | 'treasurer' | 'both'
      }
      const clinic = await db.clinics.toCollection().first()
      if (clinic) {
        await db.clinics.update(clinic.id, {
          ...(typeof val.enabled === 'boolean'
            ? { cash_handover_enabled: val.enabled }
            : {}),
          ...(val.receiver ? { cash_handover_receiver: val.receiver } : {}),
        })
      }
    }
  }
}

export async function confirmPriceListOp(params: {
  hospitalCode: string
  clinicId: string
  priceListId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'price_list.confirm',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.priceListId },
    onApply: async (db, nowIso, maker) => {
      const row = await db.price_lists.get(params.priceListId)
      if (row) {
        await db.price_lists.update(params.priceListId, {
          status: 'confirmed',
          decided_by: maker.staffId,
          decided_at: nowIso,
        })
        await applyPriceItemsLocally(db, row.items)
      }
      return [{ table: 'price_lists', id: params.priceListId }]
    },
  })
}

export async function refusePriceListOp(params: {
  hospitalCode: string
  clinicId: string
  priceListId: string
  reason: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'price_list.refuse',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.priceListId, reason: params.reason.trim() },
    onApply: async (db, nowIso, maker) => {
      await db.price_lists.update(params.priceListId, {
        status: 'refused',
        decided_by: maker.staffId,
        decided_at: nowIso,
        decision_reason: params.reason.trim(),
      })
      return [{ table: 'price_lists', id: params.priceListId }]
    },
  })
}

export async function takeBackPriceListOp(params: {
  hospitalCode: string
  clinicId: string
  priceListId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'price_list.take_back',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.priceListId },
    onApply: async (db, nowIso, maker) => {
      await db.price_lists.update(params.priceListId, {
        status: 'taken_back',
        decided_by: maker.staffId,
        decided_at: nowIso,
      })
      return [{ table: 'price_lists', id: params.priceListId }]
    },
  })
}

export async function letPriceListCountOp(params: {
  hospitalCode: string
  clinicId: string
  priceListId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'price_list.let_count',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.priceListId },
    onApply: async (db, nowIso, maker) => {
      const row = await db.price_lists.get(params.priceListId)
      if (row) {
        await db.price_lists.update(params.priceListId, {
          status: 'unconfirmed',
          decided_by: maker.staffId,
          decided_at: nowIso,
        })
        await applyPriceItemsLocally(db, row.items)
      }
      return [{ table: 'price_lists', id: params.priceListId }]
    },
  })
}

export async function askStaffRequestOp(params: {
  hospitalCode: string
  clinicId: string
  action?: 'add' | 'set_roles' | 'deactivate' | 'activate'
  targetStaffId?: string | null
  fullName: string
  username: string
  roles: Array<'cashier' | 'pharmacist' | 'storekeeper' | 'viewer'>
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<{ id: string; op: LocalOpRecord }> {
  const id = crypto.randomUUID()
  const action = params.action ?? 'add'
  const op = await enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'staff_request.ask',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: {
      id,
      action,
      target_staff_id: params.targetStaffId ?? null,
      full_name: params.fullName.trim(),
      username: params.username.trim().toLowerCase(),
      roles: params.roles,
    },
    onApply: async (db, nowIso, maker) => {
      const target = params.targetStaffId
        ? await db.staff.get(params.targetStaffId)
        : undefined
      const rec: StaffRequestRecord = {
        id,
        clinic_id: params.clinicId,
        action,
        target_staff_id: params.targetStaffId ?? null,
        full_name: params.fullName.trim(),
        username: params.username.trim().toLowerCase(),
        roles: [...params.roles],
        previous_roles: target?.roles ?? null,
        previous_active: target?.active ?? null,
        status: 'waiting',
        asked_by: maker.staffId,
        asked_at: nowIso,
        decided_by: null,
        decided_at: null,
        decision_reason: null,
        created_by: maker.staffId,
        created_at: nowIso,
        seq: 0,
      }
      await db.staff_requests.put(rec)
      return [{ table: 'staff_requests', id }]
    },
  })
  return { id, op }
}

export async function approveStaffRequestOp(params: {
  hospitalCode: string
  clinicId: string
  requestId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'staff_request.approve',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.requestId },
    onApply: async (db, nowIso, maker) => {
      const row = await db.staff_requests.get(params.requestId)
      const doneAtOnce =
        row?.action === 'set_roles' || row?.action === 'deactivate'
      if (row?.target_staff_id && row.action === 'set_roles') {
        await db.staff.update(row.target_staff_id, { roles: row.roles })
      } else if (row?.target_staff_id && row.action === 'deactivate') {
        await db.staff.update(row.target_staff_id, { active: false })
      }
      await db.staff_requests.update(params.requestId, {
        status: doneAtOnce ? 'used' : 'approved',
        decided_by: maker.staffId,
        decided_at: nowIso,
      })
      return [{ table: 'staff_requests', id: params.requestId }]
    },
  })
}

export async function refuseStaffRequestOp(params: {
  hospitalCode: string
  clinicId: string
  requestId: string
  reason?: string | null
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'staff_request.refuse',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.requestId, reason: params.reason?.trim() || null },
    onApply: async (db, nowIso, maker) => {
      await db.staff_requests.update(params.requestId, {
        status: 'refused',
        decided_by: maker.staffId,
        decided_at: nowIso,
        decision_reason: params.reason?.trim() || null,
      })
      return [{ table: 'staff_requests', id: params.requestId }]
    },
  })
}

export async function keepStaffRequestOp(params: {
  hospitalCode: string
  clinicId: string
  requestId: string
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'staff_request.keep',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.requestId },
    onApply: async (db, nowIso, maker) => {
      await db.staff_requests.update(params.requestId, {
        status: 'kept',
        decided_by: maker.staffId,
        decided_at: nowIso,
      })
      return [{ table: 'staff_requests', id: params.requestId }]
    },
  })
}

export async function undoStaffRequestOp(params: {
  hospitalCode: string
  clinicId: string
  requestId: string
  reason?: string | null
  staffId?: string
  deviceId?: string
  maker?: OpMakerInfo
}): Promise<LocalOpRecord> {
  return enqueueOfficeOp({
    hospitalCode: params.hospitalCode,
    clinicId: params.clinicId,
    type: 'staff_request.undo',
    staffId: params.staffId,
    deviceId: params.deviceId,
    maker: params.maker,
    payload: { id: params.requestId, reason: params.reason?.trim() || null },
    onApply: async (db, nowIso, maker) => {
      const row = await db.staff_requests.get(params.requestId)
      const target = row?.target_staff_id
        ? await db.staff.get(row.target_staff_id)
        : undefined
      if (row && target) {
        const all = await db.staff_requests
          .where('clinic_id')
          .equals(row.clinic_id)
          .toArray()
        const restored = staffStateAfterUndo(row, target, all)
        if (restored) await db.staff.update(target.id, { ...restored })
      }
      await db.staff_requests.update(params.requestId, {
        status: 'undone',
        decided_by: maker.staffId,
        decided_at: nowIso,
        decision_reason: params.reason?.trim() || null,
      })
      return [{ table: 'staff_requests', id: params.requestId }]
    },
  })
}
