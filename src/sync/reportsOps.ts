import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type { ComputerConfig, LocalOpRecord } from '@/db/types'
import { callStaffRpc } from '@/sync/client'
import {
  allocateNextLocalOpSeq,
  enqueueAndApplyOp,
  type OpMakerInfo,
} from '@/sync/localApply'
import { beginLocalSave, endLocalSave } from '@/sync/pwa'

export interface ActivityLogSummary {
  patient_name?: string
  patient_number?: string
  visit_number?: string
  is_emergency?: boolean
  is_walk_in?: boolean
  receipt_number?: string
  amount?: number
  method?: string
  item_count?: number
  line_count?: number
  quantity?: number
  diff_count?: number
  old_price?: number
  new_price?: number
  product_name?: string
  service_name?: string
  room_name?: string
  bed_label?: string
  department?: string
  location?: string
  supplier?: string
  issue_kind?: string
  resolved?: boolean
  target_staff_name?: string
  refused_op_type?: string
  reason?: string
}

export interface ActivityLogRow {
  id: string
  type: string
  device_time: string
  staff_id: string
  staff_name: string
  device_id: string
  device_label: string
  summary: ActivityLogSummary
}

export interface ActivityLogPageResult {
  rows: ActivityLogRow[]
  has_more: boolean
}

export async function fetchActivityLog(params: {
  hospitalCode: string
  staffId: string
  date: string | null
  filterStaffId: string | null
  recordIds: string[] | null
  beforeTime?: string | null
  beforeId?: string | null
  limit?: number
}): Promise<
  | { kind: 'ok'; data: ActivityLogPageResult }
  | { kind: 'auth_ended'; reason: string }
  | { kind: 'transient_error'; reason: string }
> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const res = await callStaffRpc<ActivityLogPageResult>(
    code,
    params.staffId,
    'read_activity_log',
    {
      p_hospital_code: code,
      p_date: params.date,
      p_staff_id: params.filterStaffId,
      p_record_ids:
        params.recordIds && params.recordIds.length > 0
          ? params.recordIds
          : null,
      p_before_time: params.beforeTime ?? null,
      p_before_id: params.beforeId ?? null,
      p_limit: params.limit ?? 50,
    },
  )
  if (res.kind !== 'ok') return res
  return {
    kind: 'ok',
    data: {
      rows: Array.isArray(res.data?.rows) ? res.data.rows : [],
      has_more: Boolean(res.data?.has_more),
    },
  }
}

export async function resolveIssueOp(input: {
  hospitalCode: string
  issueId: string
  resolved: boolean
  staffId?: string
}): Promise<LocalOpRecord> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const db = getHospitalDb(code)
  const [staffRec, computerEntry] = await Promise.all([
    input.staffId
      ? db.local_staff_auth.get(input.staffId)
      : db.local_staff_auth.toCollection().first(),
    db.device_settings.get('computer'),
  ])
  const comp = computerEntry?.value as ComputerConfig | undefined
  const maker: OpMakerInfo = {
    staffId: staffRec?.staff_id ?? input.staffId ?? 'local-staff',
    fullName: staffRec?.full_name ?? 'Staff',
    username: staffRec?.username ?? 'staff',
  }
  const deviceId = comp?.device_id ?? 'offline-device'
  const createdAt = new Date().toISOString()
  const opId = crypto.randomUUID()

  let op!: LocalOpRecord
  beginLocalSave()
  try {
    await db.transaction(
      'rw',
      [
        db.issues,
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.device_settings,
      ],
      async () => {
        const existing = await db.issues.get(input.issueId)
        if (!existing) throw new Error('issue_not_found_local')
        const key = `issues:${existing.id}`
        const shadow = await db.server_shadows.get(key)
        if (!shadow) {
          await db.server_shadows.put({
            key,
            table: 'issues',
            record_id: existing.id,
            seq: existing.seq,
            row: { ...existing },
          })
        }
        await db.issues.put({
          ...existing,
          resolved_at: input.resolved ? createdAt : null,
          resolved_by: input.resolved ? maker.staffId : null,
        })
        const localSeq = await allocateNextLocalOpSeq(db)
        op = {
          op_id: opId,
          type: 'issue.resolve',
          device_id: deviceId,
          created_at: createdAt,
          local_seq: localSeq,
          payload: {
            issue_id: input.issueId,
            resolved: input.resolved,
          },
          maker_staff_id: maker.staffId,
          maker_name: maker.fullName,
          maker_username: maker.username,
          status: 'pending',
          seq: null,
          reason: null,
          detail: null,
          depends_on_op_id: null,
          affected_records: [{ table: 'issues', id: existing.id }],
          retry_after_pull: false,
          attempts: 0,
          sent_at: null,
        }
        await db.local_ops.put(op)
        await db.pending_marks.put({
          key,
          table: 'issues',
          record_id: existing.id,
          op_id: opId,
          status: 'waiting',
        })
      },
    )
  } finally {
    endLocalSave()
  }
  globalThis.setTimeout(() => notifyHospitalDbChanged(code), 0)
  return op
}

/** Sets the existing bill line price without recording any payment. */
export async function setMissingPriceOp(input: {
  hospitalCode: string
  clinicId: string
  staffId: string
  itemId: string
  price: number
}) {
  const staff = await getHospitalDb(input.hospitalCode).local_staff_auth.get(
    input.staffId,
  )
  return enqueueAndApplyOp(input.hospitalCode, {
    type: 'bill.set_price',
    clinicId: input.clinicId,
    maker: {
      staffId: staff?.staff_id ?? input.staffId,
      fullName: staff?.full_name ?? '',
      username: staff?.username ?? '',
    },
    payload: { bill_item_id: input.itemId, unit_price: input.price },
  })
}
