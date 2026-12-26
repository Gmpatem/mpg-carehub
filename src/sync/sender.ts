import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { recomputeVisitTotalsInTx } from '@/db/visitTotals'
import type { LocalOpRecord, PatientRecord } from '@/db/types'
import { buildPatientSearchTokens } from '@/rules/patients'
import {
  callStaffRpc,
  deactivateStaffLocally,
  isStaffInactiveReason,
} from '@/sync/client'
import { loadWithRetry } from '@/lib/lazyWithRetry'
import { allocateNextLocalOpSeq, type OpMakerInfo } from '@/sync/localApply'

export const PUSH_TIMEOUT_MS = 20_000
export const PUSH_RETRY_DELAYS_MS = [2000, 5000, 15000, 60000] as const

const REVERT_ON_REJECT_OP_TYPES = new Set<string>([
  'visit.admit',
  'visit.change_bed',
  'visit.discharge',
  'visit.undo_discharge',
])

export interface ServerPushOpOutcome {
  op_id: string
  status: 'ok' | 'rejected' | 'later'
  seq?: number
  reason?: string
  detail?: string
}

export type PushOpsTransportResult =
  | { kind: 'ok'; results: ServerPushOpOutcome[] }
  | { kind: 'auth_ended'; reason: string }
  | { kind: 'transient_error'; reason: string }

export type PushOpsTransport = (params: {
  hospitalCode: string
  makerStaffId: string
  ops: Array<{
    op_id: string
    type: string
    device_id: string
    created_at: string
    payload: Record<string, unknown>
  }>
  sentAt: string
}) => Promise<PushOpsTransportResult>

export const supabasePushTransport: PushOpsTransport = async ({
  hospitalCode,
  makerStaffId,
  ops,
  sentAt,
}) => {
  const res = await callStaffRpc<ServerPushOpOutcome[]>(
    hospitalCode,
    makerStaffId,
    'push_ops',
    {
      p_hospital_code: normalizeHospitalCode(hospitalCode),
      p_ops: ops,
      p_sent_at: sentAt,
    },
    PUSH_TIMEOUT_MS,
  )
  if (res.kind !== 'ok') return res
  return { kind: 'ok', results: Array.isArray(res.data) ? res.data : [] }
}

export interface FlushResult {
  sentOkCount: number
  rejectedCount: number
  laterCount: number
  authPausedStaffIds: string[]
  deactivatedStaffIds: string[]
  transientFailed: boolean
}

function compareOpsByLocalOrder(a: LocalOpRecord, b: LocalOpRecord): number {
  const seqA = typeof a.local_seq === 'number' ? a.local_seq : 0
  const seqB = typeof b.local_seq === 'number' ? b.local_seq : 0
  if (seqA !== seqB) return seqA - seqB
  return a.created_at.localeCompare(b.created_at)
}

function propagateBlockedOps(
  allActive: readonly LocalOpRecord[],
  blockedOpIds: Set<string>,
): void {
  let added = true
  while (added) {
    added = false
    for (const op of allActive) {
      if (
        !blockedOpIds.has(op.op_id) &&
        op.depends_on_op_id &&
        blockedOpIds.has(op.depends_on_op_id)
      ) {
        blockedOpIds.add(op.op_id)
        added = true
      }
    }
  }
}

export async function flushPendingOps(
  hospitalCode: string,
  transport: PushOpsTransport = supabasePushTransport,
): Promise<FlushResult> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)

  const summary: FlushResult = {
    sentOkCount: 0,
    rejectedCount: 0,
    laterCount: 0,
    authPausedStaffIds: [],
    deactivatedStaffIds: [],
    transientFailed: false,
  }

  const allActive = (
    await db.local_ops.where('status').anyOf(['pending', 'rejected']).toArray()
  ).sort(compareOpsByLocalOrder)

  if (allActive.length === 0) return summary

  const [staffAuthList, staffRows] = await Promise.all([
    db.local_staff_auth.toArray(),
    db.staff.toArray(),
  ])
  const expiredStaffIds = new Set(
    staffAuthList.filter((s) => s.session_expired).map((s) => s.staff_id),
  )
  const staffAuthIds = new Set(staffAuthList.map((s) => s.staff_id))
  const inactiveStaffIds = new Set(
    staffRows.filter((s) => !s.active).map((s) => s.id),
  )

  const isMakerBlocked = (staffId: string) =>
    expiredStaffIds.has(staffId) ||
    inactiveStaffIds.has(staffId) ||
    !staffAuthIds.has(staffId)

  const blockedOpIds = new Set<string>()
  for (const op of allActive) {
    if (
      op.status === 'rejected' ||
      op.retry_after_pull ||
      isMakerBlocked(op.maker_staff_id)
    ) {
      blockedOpIds.add(op.op_id)
    }
  }
  propagateBlockedOps(allActive, blockedOpIds)

  const readyOps = allActive.filter(
    (op) => op.status === 'pending' && !blockedOpIds.has(op.op_id),
  )
  if (readyOps.length === 0) return summary

  // Group consecutively by maker_staff_id so each call uses ONLY that maker's login, max 50 per batch
  const batches: Array<{ makerStaffId: string; ops: LocalOpRecord[] }> = []
  for (const op of readyOps) {
    if (isMakerBlocked(op.maker_staff_id)) continue
    const last = batches[batches.length - 1]
    if (
      last &&
      last.makerStaffId === op.maker_staff_id &&
      last.ops.length < 50
    ) {
      last.ops.push(op)
    } else {
      batches.push({ makerStaffId: op.maker_staff_id, ops: [op] })
    }
  }

  let dbMutated = false
  for (const batch of batches) {
    if (expiredStaffIds.has(batch.makerStaffId)) continue

    const sendableOps = batch.ops.filter((op) => !blockedOpIds.has(op.op_id))
    if (sendableOps.length === 0) continue

    const sentAt = new Date().toISOString()
    const payloadOps = sendableOps.map((o) => ({
      op_id: o.op_id,
      type: o.type,
      device_id: o.device_id,
      created_at: o.created_at,
      payload: o.payload,
    }))

    const outcome = await transport({
      hospitalCode: code,
      makerStaffId: batch.makerStaffId,
      ops: payloadOps,
      sentAt,
    })

    if (outcome.kind === 'auth_ended') {
      for (const op of allActive) {
        if (op.maker_staff_id === batch.makerStaffId) {
          blockedOpIds.add(op.op_id)
        }
      }
      propagateBlockedOps(allActive, blockedOpIds)
      if (isStaffInactiveReason(outcome.reason)) {
        inactiveStaffIds.add(batch.makerStaffId)
        summary.deactivatedStaffIds.push(batch.makerStaffId)
        await deactivateStaffLocally(code, [batch.makerStaffId])
      } else {
        expiredStaffIds.add(batch.makerStaffId)
        summary.authPausedStaffIds.push(batch.makerStaffId)
        await db.local_staff_auth.update(batch.makerStaffId, {
          session_expired: true,
        })
      }
      dbMutated = true
      continue
    }

    if (outcome.kind === 'transient_error') {
      summary.transientFailed = true
      break
    }

    const byId = new Map(sendableOps.map((o) => [o.op_id, o]))
    await db.transaction(
      'rw',
      [
        db.local_ops,
        db.pending_marks,
        db.server_shadows,
        db.visits,
        db.bed_stays,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.visit_totals,
      ],
      async () => {
        const rejectedOpsToRevert: LocalOpRecord[] = []
        for (const res of outcome.results) {
          const localOp = byId.get(res.op_id)
          if (!localOp) continue

          if (res.status === 'ok') {
            summary.sentOkCount += 1
            await db.local_ops.update(localOp.op_id, {
              status: 'sent',
              seq: res.seq ?? null,
              reason: null,
              detail: null,
              retry_after_pull: false,
              attempts: localOp.attempts + 1,
              sent_at: sentAt,
            })
            if (localOp.type === 'op.set_aside') {
              await db.local_ops.delete(localOp.op_id)
            }
          } else if (res.status === 'rejected') {
            summary.rejectedCount += 1
            blockedOpIds.add(localOp.op_id)
            await db.local_ops.update(localOp.op_id, {
              status: 'rejected',
              reason: res.reason ?? 'invalid_content',
              detail: res.detail ?? null,
              retry_after_pull: false,
              attempts: localOp.attempts + 1,
              sent_at: sentAt,
            })
            if (REVERT_ON_REJECT_OP_TYPES.has(localOp.type)) {
              rejectedOpsToRevert.push(localOp)
            } else {
              for (const ref of localOp.affected_records) {
                const markKey = `${ref.table}:${ref.id}`
                const existingMark = await db.pending_marks.get(markKey)
                if (existingMark) {
                  await db.pending_marks.put({
                    ...existingMark,
                    op_id: localOp.op_id,
                    status: 'rejected',
                  })
                }
              }
            }
          } else if (res.status === 'later') {
            summary.laterCount += 1
            blockedOpIds.add(localOp.op_id)
            await db.local_ops.update(localOp.op_id, {
              retry_after_pull: true,
              reason: res.reason ?? null,
              attempts: localOp.attempts + 1,
              sent_at: sentAt,
            })
          }
        }

        if (rejectedOpsToRevert.length > 0) {
          const remainingPendingOps = (
            await db.local_ops.where('status').equals('pending').toArray()
          ).sort(compareOpsByLocalOrder)
          const stillPendingByKey = new Map<string, LocalOpRecord>()
          for (const o of remainingPendingOps) {
            for (const ref of o.affected_records) {
              stillPendingByKey.set(`${ref.table}:${ref.id}`, o)
            }
          }

          const touchedVisitIds = new Set<string>()
          const keysToRevert = new Map<string, string>()
          for (const rejectedOp of rejectedOpsToRevert) {
            for (const ref of rejectedOp.affected_records) {
              keysToRevert.set(`${ref.table}:${ref.id}`, rejectedOp.op_id)
            }
          }

          for (const [key, rejectedOpId] of keysToRevert) {
            const pendingOwner = stillPendingByKey.get(key)
            if (pendingOwner) {
              const [table, record_id] = key.split(':') as [
                LocalOpRecord['affected_records'][number]['table'],
                string,
              ]
              await db.pending_marks.put({
                key,
                table,
                record_id,
                op_id: pendingOwner.op_id,
                status: 'waiting',
              })
              continue
            }

            const existingMark = await db.pending_marks.get(key)
            if (existingMark && existingMark.op_id !== rejectedOpId) {
              continue
            }
            await db.pending_marks.delete(key)

            const shadow = await db.server_shadows.get(key)
            if (shadow) {
              if (shadow.table === 'visits') {
                touchedVisitIds.add(shadow.record_id)
              } else if (
                shadow.table === 'bill_items' ||
                shadow.table === 'payments' ||
                shadow.table === 'dispenses' ||
                shadow.table === 'bed_stays'
              ) {
                const curRow = (await db
                  .table(shadow.table)
                  .get(shadow.record_id)) as { visit_id?: string } | undefined
                if (curRow?.visit_id) touchedVisitIds.add(curRow.visit_id)
                const shadowVid = shadow.row?.visit_id
                if (typeof shadowVid === 'string' && shadowVid) {
                  touchedVisitIds.add(shadowVid)
                }
              }
              const tbl = db.table(shadow.table)
              if (shadow.row === null) {
                await tbl.delete(shadow.record_id)
              } else {
                await tbl.put(shadow.row)
              }
              await db.server_shadows.delete(key)
            }
          }

          if (touchedVisitIds.size > 0) {
            await recomputeVisitTotalsInTx(db, touchedVisitIds)
          }
        }
      },
    )
    propagateBlockedOps(allActive, blockedOpIds)
    dbMutated = true
  }

  if (dbMutated) {
    notifyHospitalDbChanged(code)
  }

  return summary
}

export async function clearLaterFlagsAfterPull(
  hospitalCode: string,
): Promise<number> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const pendingOps = await db.local_ops
    .where('status')
    .equals('pending')
    .toArray()
  const waiting = pendingOps.filter((o) => o.retry_after_pull)
  if (waiting.length === 0) return 0
  await db.transaction('rw', db.local_ops, async () => {
    for (const op of waiting) {
      await db.local_ops.update(op.op_id, { retry_after_pull: false })
    }
  })
  notifyHospitalDbChanged(code)
  return waiting.length
}

function collectDependentChain(
  rootOpId: string,
  allOps: LocalOpRecord[],
): LocalOpRecord[] {
  const byId = new Map(allOps.map((o) => [o.op_id, o]))
  const childrenByParent = new Map<string, LocalOpRecord[]>()
  for (const op of allOps) {
    if (op.depends_on_op_id) {
      const list = childrenByParent.get(op.depends_on_op_id) ?? []
      list.push(op)
      childrenByParent.set(op.depends_on_op_id, list)
    }
  }
  const root = byId.get(rootOpId)
  if (!root) return []
  const result: LocalOpRecord[] = []
  const queue: LocalOpRecord[] = [root]
  const seen = new Set<string>()
  while (queue.length > 0) {
    const curr = queue.shift()!
    if (seen.has(curr.op_id)) continue
    seen.add(curr.op_id)
    result.push(curr)
    for (const child of childrenByParent.get(curr.op_id) ?? []) {
      queue.push(child)
    }
  }
  result.sort(compareOpsByLocalOrder)
  return result
}

export async function retryRejectedOpChain(
  hospitalCode: string,
  rejectedOpId: string,
): Promise<string | null> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)

  let newRootId: string | null = null
  await db.transaction('rw', [db.local_ops, db.pending_marks], async () => {
    const activeOps = await db.local_ops
      .where('status')
      .anyOf(['pending', 'rejected'])
      .toArray()
    const chain = collectDependentChain(rejectedOpId, activeOps)
    if (chain.length === 0) return

    const idMap = new Map<string, string>()
    for (const op of chain) {
      idMap.set(op.op_id, crypto.randomUUID())
    }
    newRootId = idMap.get(chain[0].op_id) ?? null

    for (const op of chain) {
      const freshId = idMap.get(op.op_id)!
      const mappedDep = op.depends_on_op_id
        ? (idMap.get(op.depends_on_op_id) ?? op.depends_on_op_id)
        : null

      await db.local_ops.delete(op.op_id)
      await db.local_ops.put({
        ...op,
        op_id: freshId,
        depends_on_op_id: mappedDep,
        status: 'pending',
        seq: null,
        reason: null,
        detail: null,
        retry_after_pull: false,
      })

      for (const ref of op.affected_records) {
        const markKey = `${ref.table}:${ref.id}`
        const mark = await db.pending_marks.get(markKey)
        if (mark && (mark.op_id === op.op_id || !idMap.has(mark.op_id))) {
          await db.pending_marks.put({
            ...mark,
            op_id: freshId,
            status: 'waiting',
          })
        } else if (mark && idMap.has(mark.op_id)) {
          await db.pending_marks.put({
            ...mark,
            op_id: idMap.get(mark.op_id)!,
            status: 'waiting',
          })
        }
      }
    }
  })

  if (newRootId) {
    notifyHospitalDbChanged(code)
  }
  return newRootId
}

export async function setAsideRejectedOpChain(
  hospitalCode: string,
  params: {
    rejectedOpId: string
    admin: OpMakerInfo
    clinicId: string
    deviceId: string
    reason: string
  },
): Promise<void> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const cleanReason = params.reason.trim()
  if (!cleanReason) {
    throw new Error('reason_required')
  }
  if (cleanReason.length > 240) {
    throw new Error('reason_too_long')
  }

  const nowIso = new Date().toISOString()
  const preActiveOps = (
    await db.local_ops.where('status').anyOf(['pending', 'rejected']).toArray()
  ).sort(compareOpsByLocalOrder)
  const preChain = collectDependentChain(params.rejectedOpId, preActiveOps)
  if (preChain.length === 0) return

  // Lazy-load Zod schema only when Set aside runs so initial Lock-screen JS stays lean
  const { opSetAsidePayloadSchema } = await loadWithRetry(
    () => import('@/sync/ops/op.set_aside'),
    2,
  )

  // Validate every generated op.set_aside payload with its Zod schema BEFORE touching local data
  const validatedPayloads = new Map<string, Record<string, unknown>>()
  for (const op of preChain) {
    const candidatePayload = {
      refused_op_id: op.op_id,
      reason: cleanReason,
      op_type: op.type,
      op_content: op.payload,
      maker_staff_id: op.maker_staff_id,
      op_device_time: op.created_at,
    }
    const parsed = opSetAsidePayloadSchema.safeParse(candidatePayload)
    if (!parsed.success) {
      throw new Error('invalid_set_aside_payload')
    }
    validatedPayloads.set(op.op_id, parsed.data)
  }

  await db.transaction(
    'rw',
    [
      db.local_ops,
      db.pending_marks,
      db.server_shadows,
      db.device_settings,
      db.patients,
      db.services,
      db.products,
      db.product_units,
      db.product_barcodes,
      db.clinics,
      db.visits,
      db.bed_stays,
      db.bill_items,
      db.payments,
      db.dispenses,
      db.cash_closings,
      db.visit_totals,
    ],
    async () => {
      const activeOps = (
        await db.local_ops
          .where('status')
          .anyOf(['pending', 'rejected'])
          .toArray()
      ).sort(compareOpsByLocalOrder)
      const chain = collectDependentChain(params.rejectedOpId, activeOps)
      if (chain.length === 0) return

      const removedOpIds = new Set(chain.map((o) => o.op_id))
      const touchedKeys = new Set<string>()

      for (const op of chain) {
        const opPayload = validatedPayloads.get(op.op_id) ?? {
          refused_op_id: op.op_id,
          reason: cleanReason,
          op_type: op.type,
          op_content: op.payload,
          maker_staff_id: op.maker_staff_id,
          op_device_time: op.created_at,
        }
        const parsed = opSetAsidePayloadSchema.safeParse(opPayload)
        if (!parsed.success) {
          throw new Error('invalid_set_aside_payload')
        }
        for (const ref of op.affected_records) {
          touchedKeys.add(`${ref.table}:${ref.id}`)
        }
        await db.local_ops.delete(op.op_id)

        const nextSeq = await allocateNextLocalOpSeq(db)
        // Enqueue an op.set_aside for the Admin so server activity log keeps full details
        const setAsideOp: LocalOpRecord = {
          op_id: crypto.randomUUID(),
          type: 'op.set_aside',
          device_id: params.deviceId,
          created_at: nowIso,
          local_seq: nextSeq,
          payload: parsed.data,
          maker_staff_id: params.admin.staffId,
          maker_name: params.admin.fullName,
          maker_username: params.admin.username,
          status: 'pending',
          seq: null,
          reason: null,
          detail: null,
          depends_on_op_id: null,
          affected_records: [],
          retry_after_pull: false,
          attempts: 0,
          sent_at: null,
        }
        await db.local_ops.put(setAsideOp)
      }

      // Check remaining active ops not in removedOpIds
      const remainingOps = activeOps.filter((o) => !removedOpIds.has(o.op_id))
      const stillPendingByKey = new Map<string, LocalOpRecord>()
      for (const o of remainingOps) {
        for (const ref of o.affected_records) {
          stillPendingByKey.set(`${ref.table}:${ref.id}`, o)
        }
      }

      const touchedVisitIds = new Set<string>()
      for (const key of touchedKeys) {
        const remainingOp = stillPendingByKey.get(key)
        if (remainingOp) {
          const [table, record_id] = key.split(':') as [
            LocalOpRecord['affected_records'][number]['table'],
            string,
          ]
          await db.pending_marks.put({
            key,
            table,
            record_id,
            op_id: remainingOp.op_id,
            status: remainingOp.status === 'rejected' ? 'rejected' : 'waiting',
          })
          continue
        }

        await db.pending_marks.delete(key)
        const shadow = await db.server_shadows.get(key)
        if (shadow) {
          if (shadow.table === 'visits') {
            touchedVisitIds.add(shadow.record_id)
          } else if (
            shadow.table === 'bill_items' ||
            shadow.table === 'payments'
          ) {
            const curRow = (await db
              .table(shadow.table)
              .get(shadow.record_id)) as { visit_id?: string } | undefined
            if (curRow?.visit_id) touchedVisitIds.add(curRow.visit_id)
            const shadowVid = shadow.row?.visit_id
            if (typeof shadowVid === 'string' && shadowVid) {
              touchedVisitIds.add(shadowVid)
            }
          }
          const tbl = db.table(shadow.table)
          if (shadow.row === null) {
            await tbl.delete(shadow.record_id)
          } else if (shadow.table === 'patients') {
            const pRow = shadow.row as unknown as PatientRecord
            await tbl.put({
              ...pRow,
              search_tokens: buildPatientSearchTokens(pRow),
            })
          } else {
            await tbl.put(shadow.row)
          }
          await db.server_shadows.delete(key)
        }
      }

      if (touchedVisitIds.size > 0) {
        await recomputeVisitTotalsInTx(db, touchedVisitIds)
      }
    },
  )

  notifyHospitalDbChanged(code)
}

export class RetryBackoffScheduler {
  private failureCount = 0
  private timerId: ReturnType<typeof globalThis.setTimeout> | null = null
  private readonly run: () => Promise<boolean>

  constructor(run: () => Promise<boolean>) {
    this.run = run
  }

  async triggerNow(): Promise<void> {
    this.clearTimer()
    const ok = await this.run()
    if (ok) {
      this.failureCount = 0
      return
    }
    const idx = Math.min(this.failureCount, PUSH_RETRY_DELAYS_MS.length - 1)
    const delayMs = PUSH_RETRY_DELAYS_MS[idx]
    this.failureCount += 1
    this.timerId = globalThis.setTimeout(() => {
      this.timerId = null
      void this.triggerNow()
    }, delayMs)
  }

  schedule(): void {
    if (this.timerId !== null) return
    const idx = Math.min(this.failureCount, PUSH_RETRY_DELAYS_MS.length - 1)
    const delayMs = PUSH_RETRY_DELAYS_MS[idx]
    this.failureCount += 1
    this.timerId = globalThis.setTimeout(() => {
      this.timerId = null
      void this.triggerNow()
    }, delayMs)
  }

  reset(): void {
    this.resetBackoff()
    this.clearTimer()
  }

  resetBackoff(): void {
    this.failureCount = 0
  }

  dispose(): void {
    this.clearTimer()
  }

  private clearTimer(): void {
    if (this.timerId !== null) {
      globalThis.clearTimeout(this.timerId)
      this.timerId = null
    }
  }
}
