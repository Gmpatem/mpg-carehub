import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type {
  AffectedRecordRef,
  BedStayRecord,
  BillItemRecord,
  ComputerConfig,
  LocalOpRecord,
} from '@/db/types'
import { recomputeVisitTotalsInTx } from '@/db/visitTotals'
import {
  computeRoomBillItemId,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { allocateNextLocalOpSeq, type OpMakerInfo } from '@/sync/localApply'
import { beginLocalSave, endLocalSave } from '@/sync/pwa'
import { getHospitalSyncEngine } from '@/sync/receiver'

interface ActorInput {
  hospitalCode: string
  clinicId: string
  staffId?: string
  deviceId?: string
  createdAt?: string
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

async function finalizeAdmissionOp(
  db: ReturnType<typeof getHospitalDb>,
  params: {
    opId?: string
    type:
      | 'visit.admit'
      | 'visit.change_bed'
      | 'visit.discharge'
      | 'visit.undo_discharge'
    deviceId: string
    maker: OpMakerInfo
    createdAt: string
    payload: Record<string, unknown>
    affected: AffectedRecordRef[]
    dependsOnVisitId?: string
  },
): Promise<LocalOpRecord> {
  const opId = params.opId ?? crypto.randomUUID()
  const localSeq = await allocateNextLocalOpSeq(db)
  let dependsOnOpId: string | null = null
  if (params.dependsOnVisitId) {
    const visitMark = await db.pending_marks.get(
      `visits:${params.dependsOnVisitId}`,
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
    depends_on_op_id: dependsOnOpId,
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
  return op
}

export async function admitVisitOp(
  input: ActorInput & {
    visitId: string
    roomServiceId: string
    bedLabel: string
    admittedAt: string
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
  const bedStayId = crypto.randomUUID()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.clinics,
        db.services,
        db.visits,
        db.bed_stays,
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
        const [clinic, visit, service] = await Promise.all([
          db.clinics.get(input.clinicId),
          db.visits.get(input.visitId),
          db.services.get(input.roomServiceId),
        ])
        if (!clinic || !visit || !service || service.price === null) {
          throw new Error('admit_missing_record')
        }
        await saveShadowIfAbsent(
          db,
          'visits',
          visit.id,
          visit as unknown as Record<string, unknown>,
        )
        await db.visits.put({
          ...visit,
          admitted_at: input.admittedAt,
          room_charge_rule: clinic.room_charge_rule,
        })
        const stay: BedStayRecord = {
          id: bedStayId,
          clinic_id: input.clinicId,
          visit_id: input.visitId,
          room_service_id: input.roomServiceId,
          bed_label: input.bedLabel.trim(),
          started_at: input.admittedAt,
          ended_at: null,
          price_per_night: service.price,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'bed_stays', stay.id, undefined)
        await db.bed_stays.put(stay)

        op = await finalizeAdmissionOp(db, {
          type: 'visit.admit',
          deviceId,
          maker,
          createdAt,
          dependsOnVisitId: visit.id,
          payload: {
            visit_id: visit.id,
            bed_stay_id: stay.id,
            room_service_id: input.roomServiceId,
            bed_label: stay.bed_label,
            admitted_at: input.admittedAt,
          },
          affected: [
            { table: 'visits', id: visit.id },
            { table: 'bed_stays', id: stay.id },
          ],
        })
        await recomputeVisitTotalsInTx(db, [visit.id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function changeBedOp(
  input: ActorInput & {
    visitId: string
    roomServiceId: string
    bedLabel: string
    changedAt: string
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
  const newStayId = crypto.randomUUID()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.services,
        db.visits,
        db.bed_stays,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const [stays, service] = await Promise.all([
          db.bed_stays.where('visit_id').equals(input.visitId).toArray(),
          db.services.get(input.roomServiceId),
        ])
        if (!service || service.price === null) {
          throw new Error('room_missing_or_unpriced')
        }
        const curStay = stays
          .filter((b) => b.ended_at === null)
          .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
        if (!curStay) throw new Error('no_active_bed')

        const affected: AffectedRecordRef[] = []
        await saveShadowIfAbsent(
          db,
          'bed_stays',
          curStay.id,
          curStay as unknown as Record<string, unknown>,
        )
        await db.bed_stays.put({
          ...curStay,
          ended_at: input.changedAt,
        })
        affected.push({ table: 'bed_stays', id: curStay.id })

        const nextStay: BedStayRecord = {
          id: newStayId,
          clinic_id: input.clinicId,
          visit_id: input.visitId,
          room_service_id: input.roomServiceId,
          bed_label: input.bedLabel.trim(),
          started_at: input.changedAt,
          ended_at: null,
          price_per_night: service.price,
          created_by: maker.staffId,
          created_at: createdAt,
          seq: 0,
        }
        await saveShadowIfAbsent(db, 'bed_stays', nextStay.id, undefined)
        await db.bed_stays.put(nextStay)
        affected.push({ table: 'bed_stays', id: nextStay.id })

        op = await finalizeAdmissionOp(db, {
          type: 'visit.change_bed',
          deviceId,
          maker,
          createdAt,
          dependsOnVisitId: input.visitId,
          payload: {
            visit_id: input.visitId,
            new_bed_stay_id: nextStay.id,
            room_service_id: input.roomServiceId,
            bed_label: nextStay.bed_label,
            changed_at: input.changedAt,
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
  return op
}

export async function dischargeVisitOp(
  input: ActorInput & {
    visitId: string
    dischargedAt: string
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
  const opId = crypto.randomUUID()

  beginLocalSave()
  let op!: LocalOpRecord
  try {
    await db.transaction(
      'rw',
      [
        db.clinics,
        db.services,
        db.visits,
        db.bed_stays,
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
        const [clinic, visit, stays, services] = await Promise.all([
          db.clinics.get(input.clinicId),
          db.visits.get(input.visitId),
          db.bed_stays.where('visit_id').equals(input.visitId).toArray(),
          db.services.toArray(),
        ])
        if (!clinic || !visit || !visit.admitted_at) {
          throw new Error('discharge_invalid_visit')
        }
        const svcNames = new Map(services.map((s) => [s.id, s.name]))
        const affected: AffectedRecordRef[] = []

        const updatedStays = stays.map((s) =>
          s.ended_at === null ? { ...s, ended_at: input.dischargedAt } : s,
        )
        const curStay = stays
          .filter((b) => b.ended_at === null)
          .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
        if (curStay) {
          await saveShadowIfAbsent(
            db,
            'bed_stays',
            curStay.id,
            curStay as unknown as Record<string, unknown>,
          )
          await db.bed_stays.put({ ...curStay, ended_at: input.dischargedAt })
          affected.push({ table: 'bed_stays', id: curStay.id })
        }

        await saveShadowIfAbsent(
          db,
          'visits',
          visit.id,
          visit as unknown as Record<string, unknown>,
        )
        await db.visits.put({ ...visit, discharged_at: input.dischargedAt })
        affected.push({ table: 'visits', id: visit.id })

        const charges = computeRoomCharges({
          admittedAt: visit.admitted_at,
          leavingAt: input.dischargedAt,
          rule: (visit.room_charge_rule ??
            clinic.room_charge_rule) as RoomChargeRule,
          timeZone: clinic.time_zone,
          bedStays: updatedStays.map((s) => ({
            ...s,
            room_name: svcNames.get(s.room_service_id) ?? 'Room',
          })),
        })

        for (const line of charges.lines) {
          const itemId = computeRoomBillItemId(opId, line.bed_stay_id)
          const roomItem: BillItemRecord = {
            id: itemId,
            clinic_id: input.clinicId,
            visit_id: visit.id,
            kind: 'room',
            service_id: line.room_service_id,
            product_id: null,
            name: [line.room_name || 'Room', line.bed_label]
              .filter(Boolean)
              .join(', '),
            unit_name: line.unit_name,
            unit_size: 1,
            quantity: line.quantity,
            unit_price: line.unit_price,
            amount: line.amount,
            given_at: input.dischargedAt,
            takes_back_item_id: null,
            cancelled_at: null,
            cancelled_by: null,
            cancel_reason: null,
            created_by: maker.staffId,
            created_at: createdAt,
            seq: 0,
          }
          await saveShadowIfAbsent(db, 'bill_items', roomItem.id, undefined)
          await db.bill_items.put(roomItem)
          affected.push({ table: 'bill_items', id: roomItem.id })
        }

        op = await finalizeAdmissionOp(db, {
          opId,
          type: 'visit.discharge',
          deviceId,
          maker,
          createdAt,
          dependsOnVisitId: visit.id,
          payload: {
            visit_id: visit.id,
            discharged_at: input.dischargedAt,
          },
          affected,
        })
        await recomputeVisitTotalsInTx(db, [visit.id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

export async function undoDischargeOp(
  input: ActorInput & {
    visitId: string
    reason: string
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
        db.visits,
        db.bed_stays,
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
        const [visit, stays, items] = await Promise.all([
          db.visits.get(input.visitId),
          db.bed_stays.where('visit_id').equals(input.visitId).toArray(),
          db.bill_items.where('visit_id').equals(input.visitId).toArray(),
        ])
        if (!visit || !visit.discharged_at) {
          throw new Error('undo_discharge_invalid_visit')
        }
        const affected: AffectedRecordRef[] = []

        for (const it of items) {
          if (it.kind === 'room' && it.cancelled_at === null) {
            await saveShadowIfAbsent(
              db,
              'bill_items',
              it.id,
              it as unknown as Record<string, unknown>,
            )
            await db.bill_items.put({
              ...it,
              cancelled_at: createdAt,
              cancelled_by: maker.staffId,
              cancel_reason: `Discharge undone: ${input.reason.trim()}`,
            })
            affected.push({ table: 'bill_items', id: it.id })
          }
        }

        const lastStay = stays
          .filter(
            (b) =>
              b.ended_at === null ||
              Date.parse(b.ended_at) > Date.parse(b.started_at),
          )
          .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
        if (lastStay) {
          await saveShadowIfAbsent(
            db,
            'bed_stays',
            lastStay.id,
            lastStay as unknown as Record<string, unknown>,
          )
          await db.bed_stays.put({ ...lastStay, ended_at: null })
          affected.push({ table: 'bed_stays', id: lastStay.id })
        }

        await saveShadowIfAbsent(
          db,
          'visits',
          visit.id,
          visit as unknown as Record<string, unknown>,
        )
        await db.visits.put({ ...visit, discharged_at: null })
        affected.push({ table: 'visits', id: visit.id })

        op = await finalizeAdmissionOp(db, {
          type: 'visit.undo_discharge',
          deviceId,
          maker,
          createdAt,
          dependsOnVisitId: visit.id,
          payload: {
            visit_id: visit.id,
            reason: input.reason.trim(),
          },
          affected,
        })
        await recomputeVisitTotalsInTx(db, [visit.id])
      },
    )
  } finally {
    endLocalSave()
  }
  getHospitalSyncEngine(code).requestSaveSync()
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}
