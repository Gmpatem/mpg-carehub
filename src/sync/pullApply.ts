import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { recomputeVisitTotalsInTx } from '@/db/visitTotals'
import type {
  ComputerConfig,
  LocalOpRecord,
  PatientRecord,
  PendingMarkRecord,
  ServerShadowRecord,
  SyncStateMeta,
  SyncedTableName,
} from '@/db/types'
import { buildPatientSearchTokens } from '@/rules/patients'
import { callStaffRpc } from '@/sync/client'

export const PULL_PAGE_LIMIT = 2000
export const PULL_TIMEOUT_MS = 20_000

export interface PullChangeItem {
  table: SyncedTableName
  seq: number
  row: Record<string, unknown>
}

export interface PullChangesResponse {
  data_version: number
  last_seq: number
  next_seq: number
  has_more: boolean
  server_time: string
  changes: PullChangeItem[]
}

export type PullChangesTransportResult =
  | { kind: 'ok'; data: PullChangesResponse }
  | { kind: 'auth_ended'; reason: string }
  | { kind: 'transient_error'; reason: string }

export type PullChangesTransport = (params: {
  hospitalCode: string
  staffId: string
  sinceSeq: number
  limit: number
}) => Promise<PullChangesTransportResult>

export const supabasePullTransport: PullChangesTransport = async ({
  hospitalCode,
  staffId,
  sinceSeq,
  limit,
}) => {
  const code = normalizeHospitalCode(hospitalCode)
  const computerEntry =
    await getHospitalDb(code).device_settings.get('computer')
  const compConfig = computerEntry?.value as ComputerConfig | undefined
  const deviceId = compConfig?.device_id ?? null
  const deviceKind = compConfig?.device_kind ?? null

  const res = await callStaffRpc<PullChangesResponse>(
    hospitalCode,
    staffId,
    'pull_changes',
    {
      p_hospital_code: code,
      p_since_seq: sinceSeq,
      p_limit: limit,
      p_device_id: deviceId,
      p_device_kind: deviceKind,
    },
    PULL_TIMEOUT_MS,
  )
  if (res.kind !== 'ok') return res
  return { kind: 'ok', data: res.data }
}

export interface ApplyPullOutcome {
  appliedCount: number
  shadowedCount: number
  dataVersionChanged: boolean
  previousDataVersion: number | null
  clockWrong: boolean
  unknownTableSeen: boolean
  deactivatedStaffIds: string[]
}

export async function applyPullPage(
  hospitalCode: string,
  page: PullChangesResponse,
  options: {
    allowDataVersionChange?: boolean
    preserveDataVersion?: boolean
    deferInitialDownloadDone?: boolean
    skipNotify?: boolean
  } = {},
): Promise<ApplyPullOutcome> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)

  const knownTables = new Set(db.tables.map((t) => t.name))
  let unknownTableSeen = false
  const yieldEvery = page.changes.length > 1200 ? 500 : 100
  const byTable = new Map<
    SyncedTableName,
    Map<string, { seq: number; row: Record<string, unknown> }>
  >()
  for (let i = 0; i < page.changes.length; i++) {
    if (i > 0 && i % yieldEvery === 0) {
      await new Promise((r) => globalThis.setTimeout(r, 0))
    }
    const ch = page.changes[i]
    if (!knownTables.has(ch.table)) {
      unknownTableSeen = true
      continue
    }
    const id = String(ch.row.id ?? '')
    if (!id) continue
    let tableMap = byTable.get(ch.table)
    if (!tableMap) {
      tableMap = new Map()
      byTable.set(ch.table, tableMap)
    }
    const row =
      ch.table === 'patients'
        ? {
            ...ch.row,
            search_tokens: buildPatientSearchTokens(
              ch.row as unknown as PatientRecord,
            ),
          }
        : ch.row
    const prev = tableMap.get(id)
    if (!prev || ch.seq >= prev.seq) {
      tableMap.set(id, { seq: ch.seq, row })
    }
  }

  const touchesVisitTotals =
    byTable.has('visits') ||
    byTable.has('bill_items') ||
    byTable.has('payments') ||
    byTable.has('dispenses')

  const touchedTableObjs = Array.from(byTable.keys()).map((name) =>
    db.table(name),
  )
  const extraTotalsTables = touchesVisitTotals
    ? [db.visits, db.bill_items, db.payments, db.dispenses, db.visit_totals]
    : []
  const nowIso = new Date().toISOString()
  const serverTimeMs = new Date(page.server_time).getTime()
  const skewMs = Number.isFinite(serverTimeMs)
    ? Math.abs(serverTimeMs - Date.now())
    : 0
  const clockWrong = skewMs > 300_000

  let appliedCount = 0
  let shadowedCount = 0
  let dataVersionChanged = false
  let previousDataVersion: number | null = null
  const deactivatedStaffIds: string[] = []

  await db.transaction(
    'rw',
    [
      ...touchedTableObjs,
      ...extraTotalsTables,
      db.pending_marks,
      db.server_shadows,
      db.local_ops,
      db.device_settings,
    ],
    async () => {
      const syncEntry = await db.device_settings.get('sync')
      const prevMeta = (syncEntry?.value as SyncStateMeta | undefined) ?? {
        last_seq: 0,
        data_version: page.data_version,
        last_sync_at: null,
        initial_download_done: false,
        total_estimated_rows: page.last_seq,
        downloaded_rows: 0,
        current_table: null,
      }

      if (
        prevMeta.initial_download_done &&
        prevMeta.data_version !== page.data_version &&
        !options.allowDataVersionChange
      ) {
        dataVersionChanged = true
        previousDataVersion = prevMeta.data_version
        return
      }

      const pendingMarks = await db.pending_marks.toArray()
      const opIds =
        pendingMarks.length > 0
          ? Array.from(new Set(pendingMarks.map((m) => m.op_id)))
          : []
      const activeOps =
        opIds.length > 0
          ? (await db.local_ops.bulkGet(opIds)).filter(
              (o): o is LocalOpRecord => Boolean(o),
            )
          : []

      const opById = new Map<string, LocalOpRecord>(
        activeOps.map((o) => [o.op_id, o]),
      )
      const stillProtectedKeys = new Map<string, PendingMarkRecord>()
      const marksToDelete: string[] = []

      for (const mark of pendingMarks) {
        const ownerOp = opById.get(mark.op_id)
        const canClear =
          !ownerOp ||
          ownerOp.status === 'set_aside' ||
          (ownerOp.status === 'sent' &&
            ownerOp.seq !== null &&
            page.next_seq >= ownerOp.seq)

        if (canClear) {
          marksToDelete.push(mark.key)
        } else {
          stillProtectedKeys.set(mark.key, mark)
        }
      }

      if (marksToDelete.length > 0) {
        await db.pending_marks.bulkDelete(marksToDelete)
        await db.server_shadows.bulkDelete(marksToDelete)
      }

      const shadowsToPut: ServerShadowRecord[] = []
      const touchedVisitIds = new Set<string>()

      for (const [tableName, rowMap] of byTable.entries()) {
        const tbl = db.table(tableName)
        const ids = Array.from(rowMap.keys())
        const skipDiff =
          !prevMeta.initial_download_done && stillProtectedKeys.size === 0
        const existingRows: Array<unknown> = []
        if (!skipDiff) {
          for (let off = 0; off < ids.length; off += 100) {
            const chunk = await tbl.bulkGet(ids.slice(off, off + 100))
            for (const row of chunk) {
              existingRows.push(row)
            }
          }
        }
        const rowsToPut: Record<string, unknown>[] = []

        for (let i = 0; i < ids.length; i++) {
          const id = ids[i]
          const incoming = rowMap.get(id)!
          const key = `${tableName}:${id}`

          if (tableName === 'staff' && incoming.row.active === false) {
            deactivatedStaffIds.push(id)
          }

          if (stillProtectedKeys.has(key)) {
            shadowsToPut.push({
              key,
              table: tableName,
              record_id: id,
              seq: incoming.seq,
              row: incoming.row,
            })
            shadowedCount += 1
            continue
          }

          if (!skipDiff) {
            const current = existingRows[i] as { seq?: number } | undefined
            if (current && current.seq === incoming.seq) {
              continue
            }
          }

          rowsToPut.push(incoming.row)
          appliedCount += 1
          if (tableName === 'visits') {
            touchedVisitIds.add(id)
          } else if (
            tableName === 'bill_items' ||
            tableName === 'payments' ||
            tableName === 'dispenses'
          ) {
            const vid = incoming.row.visit_id
            if (typeof vid === 'string' && vid) touchedVisitIds.add(vid)
          }
        }

        if (rowsToPut.length > 0) {
          if (skipDiff) {
            await tbl.bulkPut(rowsToPut)
          } else {
            for (let off = 0; off < rowsToPut.length; off += 100) {
              await tbl.bulkPut(rowsToPut.slice(off, off + 100))
            }
          }
        }
      }

      const incomingDevices = byTable.get('devices')
      if (incomingDevices && incomingDevices.size > 0) {
        const curCompSetting = await db.device_settings.get('computer')
        const curComp = curCompSetting?.value as ComputerConfig | undefined
        if (curComp) {
          const entry = incomingDevices.get(curComp.device_id)
          const updatedDevice = entry?.row as
            | { label?: string; department?: ComputerConfig['department'] }
            | undefined
          if (
            updatedDevice &&
            ((typeof updatedDevice.label === 'string' &&
              updatedDevice.label !== curComp.label) ||
              (updatedDevice.department !== undefined &&
                updatedDevice.department !== curComp.department))
          ) {
            await db.device_settings.put({
              key: 'computer',
              value: {
                ...curComp,
                label:
                  typeof updatedDevice.label === 'string'
                    ? updatedDevice.label
                    : curComp.label,
                department: updatedDevice.department ?? curComp.department,
              },
            })
          }
        }
      }

      if (shadowsToPut.length > 0) {
        for (let off = 0; off < shadowsToPut.length; off += 50) {
          await db.server_shadows.bulkPut(shadowsToPut.slice(off, off + 50))
        }
      }

      if (touchedVisitIds.size > 0) {
        if (!prevMeta.initial_download_done && stillProtectedKeys.size === 0) {
          await db.device_settings.put({
            key: 'visit_totals_rebuild_pending',
            value: true,
          })
        } else {
          await recomputeVisitTotalsInTx(db, touchedVisitIds)
        }
      }

      const lastTable =
        page.changes.length > 0
          ? page.changes[page.changes.length - 1].table
          : (prevMeta.current_table ?? null)

      const nextMeta: SyncStateMeta = {
        // Keep last_seq behind any unknown table so updating the app later downloads it.
        last_seq: unknownTableSeen ? prevMeta.last_seq : page.next_seq,
        data_version: options.preserveDataVersion
          ? prevMeta.data_version
          : page.data_version,
        last_sync_at: nowIso,
        initial_download_done: Boolean(
          prevMeta.initial_download_done ||
          (!page.has_more &&
            !unknownTableSeen &&
            !options.deferInitialDownloadDone),
        ),
        total_estimated_rows: Math.max(
          page.last_seq,
          prevMeta.total_estimated_rows,
        ),
        downloaded_rows: Math.min(
          unknownTableSeen ? prevMeta.last_seq : page.next_seq,
          page.last_seq,
        ),
        current_table: lastTable,
      }

      await db.device_settings.put({ key: 'sync', value: nextMeta })
      await db.device_settings.put({
        key: 'clock_check',
        value: {
          server_time_at_sync: page.server_time,
          local_time_at_sync: nowIso,
          skew_ms: skewMs,
          clock_wrong: clockWrong,
        },
      })
    },
  )

  if (!options.skipNotify) {
    notifyHospitalDbChanged(code)
  }

  return {
    appliedCount,
    shadowedCount,
    dataVersionChanged,
    previousDataVersion,
    clockWrong,
    unknownTableSeen,
    deactivatedStaffIds,
  }
}
