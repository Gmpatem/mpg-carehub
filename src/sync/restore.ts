import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import {
  SYNCED_TABLES,
  type ComputerConfig,
  type PendingMarkRecord,
  type ReservedNumbersState,
  type RestoreJobState,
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
const RESTORE_JOB_KEY = 'restore_job'
const RESTORE_SEEN_PREFIX = 'restore_seen:'

interface RestoreSeenPageRecord {
  job_id: string
  since_seq: number
  next_seq: number
  has_more: boolean
  records: Partial<Record<SyncedTableName, string[]>>
}

export async function getActiveRestoreJob(
  hospitalCode: string,
): Promise<RestoreJobState | null> {
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  const entry = await db.device_settings.get(RESTORE_JOB_KEY)
  const val = entry?.value as RestoreJobState | undefined
  if (
    !val ||
    typeof val.target_data_version !== 'number' ||
    typeof val.job_id !== 'string' ||
    !val.job_id
  ) {
    return null
  }
  return val
}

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
  shouldAbort?: () => boolean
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
  const pushTransport = options.pushTransport ?? supabasePushTransport
  const pullTransport = options.pullTransport ?? supabasePullTransport

  const saveJob = async (job: RestoreJobState) => {
    await db.device_settings.put({ key: RESTORE_JOB_KEY, value: job })
  }

  let job = await getActiveRestoreJob(code)
  if (!job || job.target_data_version !== options.newDataVersion) {
    await db.device_settings
      .where('key')
      .startsWith(RESTORE_SEEN_PREFIX)
      .delete()
    job = {
      job_id: crypto.randomUUID(),
      target_data_version: options.newDataVersion,
      step: 'register_device',
      pull_cursor_seq: 0,
      server_last_seq: 0,
      cutoff_iso: new Date(nowMs - SENT_OP_RETENTION_MS).toISOString(),
      started_at: new Date(nowMs).toISOString(),
    }
    await saveJob(job)
  }

  if (job.step === 'register_device') {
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

    // Re-mark sent ops from the last 14 days once when advancing to replay_ops
    await db.transaction(
      'rw',
      [db.local_ops, db.pending_marks, db.device_settings],
      async () => {
        const recentSent = await db.local_ops
          .where('status')
          .equals('sent')
          .and((op) => op.created_at >= job!.cutoff_iso)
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
        job = { ...job!, step: 'replay_ops' }
        await db.device_settings.put({ key: RESTORE_JOB_KEY, value: job })
      },
    )
  }

  if (job.step === 'replay_ops') {
    const pushOutcome = await flushPendingOps(code, pushTransport)
    if (pushOutcome.transientFailed) {
      return false
    }
    job = { ...job, step: 'reserve_numbers' }
    await saveJob(job)
  }

  if (job.step === 'reserve_numbers') {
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
      if (
        pRes.kind !== 'ok' ||
        !pRes.data ||
        vRes.kind !== 'ok' ||
        !vRes.data
      ) {
        return false
      }
      freshReserved = {
        patient: expandRange(pRes.data.start, pRes.data.end),
        visit: expandRange(vRes.data.start, vRes.data.end),
      }
    }

    await db.transaction('rw', db.device_settings, async () => {
      await db.device_settings.put({
        key: 'reserved_numbers',
        value: freshReserved,
      })
      await db.device_settings
        .where('key')
        .startsWith(RESTORE_SEEN_PREFIX)
        .delete()
      const syncEntry = await db.device_settings.get('sync')
      const prevSync = syncEntry?.value as SyncStateMeta | undefined
      if (prevSync) {
        await db.device_settings.put({
          key: 'sync',
          value: { ...prevSync, last_seq: 0 },
        })
      }
      job = {
        ...job!,
        step: 'pulling',
        pull_cursor_seq: 0,
      }
      await db.device_settings.put({ key: RESTORE_JOB_KEY, value: job })
    })
  }

  if (job.step === 'pulling') {
    while (true) {
      if (options.shouldAbort?.()) return false
      const pageCursor = job.pull_cursor_seq
      const res = await pullTransport({
        hospitalCode: code,
        staffId: options.activeStaffId,
        sinceSeq: pageCursor,
        limit: PULL_PAGE_LIMIT,
      })

      if (options.shouldAbort?.() || res.kind !== 'ok') {
        return false
      }

      if (res.data.data_version !== job.target_data_version) {
        // Server was restored again mid-download -> restart for newest version
        await db.device_settings.delete(RESTORE_JOB_KEY)
        return performDatabaseRestore({
          ...options,
          newDataVersion: res.data.data_version,
        })
      }

      const pageSeen: Partial<Record<SyncedTableName, string[]>> = {}
      const pageSeenSets = new Map<SyncedTableName, Set<string>>()
      for (const ch of res.data.changes) {
        const id = String(ch.row.id ?? '')
        if (!id) continue
        let set = pageSeenSets.get(ch.table)
        if (!set) {
          set = new Set()
          pageSeenSets.set(ch.table, set)
        }
        set.add(id)
      }
      for (const [tblName, set] of pageSeenSets.entries()) {
        pageSeen[tblName] = Array.from(set)
      }

      await applyPullPage(code, res.data, {
        allowDataVersionChange: true,
        preserveDataVersion: true,
      })

      const nextStep = res.data.has_more ? 'pulling' : 'cleanup'
      let jobStillValid = true
      await db.transaction('rw', db.device_settings, async () => {
        const current = (await db.device_settings.get(RESTORE_JOB_KEY))
          ?.value as RestoreJobState | undefined
        if (!current || current.job_id !== job!.job_id) {
          jobStillValid = false
          return
        }
        await db.device_settings.put({
          key: `${RESTORE_SEEN_PREFIX}${pageCursor}`,
          value: {
            job_id: job!.job_id,
            since_seq: pageCursor,
            next_seq: res.data.next_seq,
            has_more: res.data.has_more,
            records: pageSeen,
          } satisfies RestoreSeenPageRecord,
        })
        job = {
          ...job!,
          step: nextStep,
          pull_cursor_seq: res.data.next_seq,
          server_last_seq: res.data.last_seq,
        }
        await db.device_settings.put({ key: RESTORE_JOB_KEY, value: job })
      })
      if (!jobStillValid) {
        return false
      }

      if (!res.data.has_more) {
        break
      }
    }
  }

  // Step 'cleanup': inside the same transaction that deletes, re-read restore_job and verify
  // that this is still the same job and seen pages form a gap-free chain from 0 to the end.
  const activeJobId = job.job_id
  const expectedVersion = job.target_data_version
  let cleanupApplied = false
  const tableObjs = SYNCED_TABLES.map((name) => db.table(name))
  await db.transaction(
    'rw',
    [
      ...tableObjs,
      db.visit_totals,
      db.pending_marks,
      db.local_ops,
      db.device_settings,
    ],
    async () => {
      const latestJob = (await db.device_settings.get(RESTORE_JOB_KEY))
        ?.value as RestoreJobState | undefined
      if (
        !latestJob ||
        latestJob.job_id !== activeJobId ||
        latestJob.target_data_version !== expectedVersion ||
        latestJob.step !== 'cleanup'
      ) {
        return
      }

      const seenEntries = await db.device_settings
        .where('key')
        .startsWith(RESTORE_SEEN_PREFIX)
        .toArray()
      const pagesBySinceSeq = new Map<number, RestoreSeenPageRecord>()
      for (const entry of seenEntries) {
        const val = entry.value as RestoreSeenPageRecord | undefined
        if (
          val &&
          val.job_id === activeJobId &&
          typeof val.since_seq === 'number' &&
          typeof val.next_seq === 'number'
        ) {
          pagesBySinceSeq.set(val.since_seq, val)
        }
      }

      const seenIdsByTable = new Map<SyncedTableName, Set<string>>()
      for (const tblName of SYNCED_TABLES) {
        seenIdsByTable.set(tblName, new Set())
      }

      let cursor = 0
      let reachedEnd = false
      const visited = new Set<number>()
      while (true) {
        if (visited.has(cursor)) break
        visited.add(cursor)
        const page = pagesBySinceSeq.get(cursor)
        if (!page) break
        for (const [tblName, ids] of Object.entries(page.records ?? {})) {
          const target = seenIdsByTable.get(tblName as SyncedTableName)
          if (target && Array.isArray(ids)) {
            for (const id of ids) target.add(id)
          }
        }
        if (!page.has_more) {
          reachedEnd = page.next_seq === latestJob.pull_cursor_seq
          break
        }
        if (page.next_seq <= cursor) break
        cursor = page.next_seq
      }

      if (!reachedEnd) {
        return
      }

      const finalNextSeq = latestJob.pull_cursor_seq
      const finalServerLastSeq = latestJob.server_last_seq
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
          if (tableName === 'visits') {
            await db.visit_totals.bulkDelete(toDelete)
          }
        }
      }

      const prevMeta = existingSyncEntry?.value as SyncStateMeta | undefined
      await db.device_settings.put({
        key: 'sync',
        value: {
          last_seq: finalNextSeq,
          data_version: latestJob.target_data_version,
          last_sync_at: new Date().toISOString(),
          initial_download_done: true,
          total_estimated_rows: finalServerLastSeq,
          downloaded_rows: finalNextSeq,
          current_table: prevMeta?.current_table ?? null,
        } satisfies SyncStateMeta,
      })
      await db.device_settings.delete(RESTORE_JOB_KEY)
      await db.device_settings
        .where('key')
        .startsWith(RESTORE_SEEN_PREFIX)
        .delete()
      cleanupApplied = true
    },
  )

  if (!cleanupApplied) {
    return false
  }

  await pruneOldSentOps(code, nowMs)
  notifyHospitalDbChanged(code)
  return true
}
