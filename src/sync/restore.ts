import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import {
  SYNCED_TABLES,
  type ComputerConfig,
  type PendingMarkRecord,
  type ReservedNumbersState,
  type SyncStateMeta,
  type SyncedTableName,
} from '@/db/types'
import { callStaffRpc } from '@/sync/client'
import {
  PULL_PAGE_LIMIT,
  PULL_TIMEOUT_MS,
  applyPullPage,
  supabasePullTransport,
  type PullChangesTransport,
} from '@/sync/pullApply'
import {
  flushPendingOps,
  supabasePushTransport,
  type PushOpsTransport,
} from '@/sync/sender'

export const SENT_OP_RETENTION_MS = 14 * 24 * 60 * 60 * 1000

export async function pruneOldSentOps(
  hospitalCode: string,
  nowMs = Date.now(),
): Promise<number> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const cutoffIso = new Date(nowMs - SENT_OP_RETENTION_MS).toISOString()

  const oldSent = await db.local_ops
    .where('status')
    .equals('sent')
    .and((op) => op.created_at < cutoffIso)
    .toArray()

  if (oldSent.length === 0) return 0

  const marks = await db.pending_marks.toArray()
  const markedOpIds = new Set(marks.map((m) => m.op_id))
  const toDelete = oldSent
    .filter((op) => !markedOpIds.has(op.op_id))
    .map((op) => op.op_id)

  if (toDelete.length > 0) {
    await db.local_ops.bulkDelete(toDelete)
  }
  return toDelete.length
}

function expandRange(start: number, end: number): number[] {
  const nums: number[] = []
  for (let n = start; n <= end; n += 1) {
    nums.push(n)
  }
  return nums
}

export interface PerformRestoreOptions {
  hospitalCode: string
  newDataVersion: number
  activeStaffId: string
  nowMs?: number
  registerDeviceFn?: (computer: ComputerConfig) => Promise<void>
  reserveNumbersFn?: () => Promise<ReservedNumbersState>
  pushTransport?: PushOpsTransport
  pullTransport?: PullChangesTransport
}

export async function performDatabaseRestore(
  options: PerformRestoreOptions,
): Promise<boolean> {
  const code = normalizeHospitalCode(options.hospitalCode)
  const db = getHospitalDb(code)
  const nowMs = options.nowMs ?? Date.now()
  const cutoffIso = new Date(nowMs - SENT_OP_RETENTION_MS).toISOString()
  const pushTransport = options.pushTransport ?? supabasePushTransport
  const pullTransport = options.pullTransport ?? supabasePullTransport

  const computerEntry = await db.device_settings.get('computer')
  const computer = computerEntry?.value as ComputerConfig | undefined

  if (computer) {
    if (options.registerDeviceFn) {
      await options.registerDeviceFn(computer)
    } else {
      const regRes = await callStaffRpc(
        code,
        options.activeStaffId,
        'register_device',
        {
          p_hospital_code: code,
          p_label: computer.label,
          p_department: computer.department,
          p_device_id: computer.device_id,
          p_device_number: computer.device_number,
        },
        PULL_TIMEOUT_MS,
      )
      if (regRes.kind !== 'ok') {
        return false
      }
    }
  }

  // Re-mark sent ops from the last 14 days so server gaps are restored once each under maker's login
  await db.transaction('rw', [db.local_ops, db.pending_marks], async () => {
    const recentSent = await db.local_ops
      .where('status')
      .equals('sent')
      .and((op) => op.created_at >= cutoffIso)
      .toArray()

    for (const op of recentSent) {
      await db.local_ops.update(op.op_id, {
        status: 'pending',
        seq: null,
      })
      for (const ref of op.affected_records) {
        const markKey = `${ref.table}:${ref.id}`
        const existing = await db.pending_marks.get(markKey)
        if (!existing) {
          await db.pending_marks.put({
            key: markKey,
            table: ref.table,
            record_id: ref.id,
            op_id: op.op_id,
            status: 'waiting',
          } satisfies PendingMarkRecord)
        }
      }
    }
  })

  const pushOutcome = await flushPendingOps(code, pushTransport)
  if (pushOutcome.transientFailed) {
    return false
  }

  // Drop unused reserved numbers and allocate fresh blocks after replayed records bumped counters
  let freshReserved: ReservedNumbersState
  if (options.reserveNumbersFn) {
    freshReserved = await options.reserveNumbersFn()
  } else {
    const [pRes, vRes] = await Promise.all([
      callStaffRpc<{ start: number; end: number }>(
        code,
        options.activeStaffId,
        'reserve_numbers',
        { p_hospital_code: code, p_kind: 'patient', p_count: 200 },
        PULL_TIMEOUT_MS,
      ),
      callStaffRpc<{ start: number; end: number }>(
        code,
        options.activeStaffId,
        'reserve_numbers',
        { p_hospital_code: code, p_kind: 'visit', p_count: 200 },
        PULL_TIMEOUT_MS,
      ),
    ])
    if (pRes.kind !== 'ok' || !pRes.data || vRes.kind !== 'ok' || !vRes.data) {
      return false
    }
    freshReserved = {
      patient: expandRange(pRes.data.start, pRes.data.end),
      visit: expandRange(vRes.data.start, vRes.data.end),
    }
  }

  await db.device_settings.put({
    key: 'reserved_numbers',
    value: freshReserved,
  })

  // Pull everything afresh from seq 0, keeping existing rows live until the last page completes
  const seenIdsByTable = new Map<SyncedTableName, Set<string>>()
  for (const tblName of SYNCED_TABLES) {
    seenIdsByTable.set(tblName, new Set())
  }

  let cursorSeq = 0
  let finalNextSeq = 0
  let finalServerLastSeq = 0

  while (true) {
    const res = await pullTransport({
      hospitalCode: code,
      staffId: options.activeStaffId,
      sinceSeq: cursorSeq,
      limit: PULL_PAGE_LIMIT,
    })

    if (res.kind !== 'ok') {
      return false
    }

    for (const ch of res.data.changes) {
      const id = String(ch.row.id ?? '')
      if (id) {
        seenIdsByTable.get(ch.table)?.add(id)
      }
    }

    await applyPullPage(code, res.data, { allowDataVersionChange: true })

    cursorSeq = res.data.next_seq
    finalNextSeq = res.data.next_seq
    finalServerLastSeq = res.data.last_seq

    if (!res.data.has_more) {
      break
    }
  }

  // Only after the entire download finishes, remove local non-waiting rows missing from server
  const tableObjs = SYNCED_TABLES.map((name) => db.table(name))
  await db.transaction(
    'rw',
    [...tableObjs, db.pending_marks, db.local_ops, db.device_settings],
    async () => {
      const [marks, ops, existingSyncEntry] = await Promise.all([
        db.pending_marks.toArray(),
        db.local_ops
          .where('status')
          .anyOf(['pending', 'sent', 'rejected'])
          .toArray(),
        db.device_settings.get('sync'),
      ])

      const protectedKeys = new Set<string>(marks.map((m) => m.key))
      for (const op of ops) {
        if (
          op.status === 'pending' ||
          op.status === 'rejected' ||
          op.seq === null ||
          op.seq > finalNextSeq
        ) {
          for (const ref of op.affected_records) {
            protectedKeys.add(`${ref.table}:${ref.id}`)
          }
        }
      }

      for (const tableName of SYNCED_TABLES) {
        const tbl = db.table(tableName)
        const keys = (await tbl.toCollection().primaryKeys()) as string[]
        const seenIds = seenIdsByTable.get(tableName) ?? new Set<string>()
        const toDelete = keys.filter(
          (id) => !seenIds.has(id) && !protectedKeys.has(`${tableName}:${id}`),
        )
        if (toDelete.length > 0) {
          await tbl.bulkDelete(toDelete)
        }
      }

      const prevMeta = existingSyncEntry?.value as SyncStateMeta | undefined
      await db.device_settings.put({
        key: 'sync',
        value: {
          last_seq: finalNextSeq,
          data_version: options.newDataVersion,
          last_sync_at: new Date().toISOString(),
          initial_download_done: true,
          total_estimated_rows: finalServerLastSeq,
          downloaded_rows: finalNextSeq,
          current_table: prevMeta?.current_table ?? null,
        } satisfies SyncStateMeta,
      })
    },
  )

  await pruneOldSentOps(code, nowMs)
  notifyHospitalDbChanged(code)
  return true
}
