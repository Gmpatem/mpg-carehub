import { useSyncExternalStore } from 'react'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { startSyncLeaderLock } from '@/db/locks'
import type {
  LocalOpRecord,
  PendingMarkRecord,
  ReservedNumbersState,
  ServerShadowRecord,
  SyncStateMeta,
  SyncedTableName,
} from '@/db/types'
import { callStaffRpc, getStaffSupabaseClient } from '@/sync/client'
import {
  RetryBackoffScheduler,
  clearLaterFlagsAfterPull,
  flushPendingOps,
  type PushOpsTransport,
} from '@/sync/sender'

export const PULL_PAGE_LIMIT = 2000
export const PULL_TIMEOUT_MS = 20_000
export const REALTIME_DEBOUNCE_MS = 1000
export const SAFETY_POLL_CONNECTED_MS = 5 * 60 * 1000
export const SAFETY_POLL_DISCONNECTED_MS = 60 * 1000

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
  const res = await callStaffRpc<PullChangesResponse>(
    hospitalCode,
    staffId,
    'pull_changes',
    {
      p_hospital_code: normalizeHospitalCode(hospitalCode),
      p_since_seq: sinceSeq,
      p_limit: limit,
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
  deactivatedStaffIds: string[]
}

export async function applyPullPage(
  hospitalCode: string,
  page: PullChangesResponse,
  options: { allowDataVersionChange?: boolean } = {},
): Promise<ApplyPullOutcome> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)

  // Group changes by table keeping highest seq per row id
  const byTable = new Map<
    SyncedTableName,
    Map<string, { seq: number; row: Record<string, unknown> }>
  >()
  for (const ch of page.changes) {
    const id = String(ch.row.id ?? '')
    if (!id) continue
    let tableMap = byTable.get(ch.table)
    if (!tableMap) {
      tableMap = new Map()
      byTable.set(ch.table, tableMap)
    }
    const prev = tableMap.get(id)
    if (!prev || ch.seq >= prev.seq) {
      tableMap.set(id, { seq: ch.seq, row: ch.row })
    }
  }

  const touchedTableObjs = Array.from(byTable.keys()).map((name) =>
    db.table(name),
  )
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

      const [pendingMarks, activeOps] = await Promise.all([
        db.pending_marks.toArray(),
        db.local_ops
          .where('status')
          .anyOf(['pending', 'sent', 'rejected'])
          .toArray(),
      ])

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

      for (const [tableName, rowMap] of byTable.entries()) {
        const tbl = db.table(tableName)
        const ids = Array.from(rowMap.keys())
        const existingRows = await tbl.bulkGet(ids)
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

          const current = existingRows[i] as { seq?: number } | undefined
          if (current && current.seq === incoming.seq) {
            continue
          }

          rowsToPut.push(incoming.row)
          appliedCount += 1
        }

        if (rowsToPut.length > 0) {
          await tbl.bulkPut(rowsToPut)
        }
      }

      if (shadowsToPut.length > 0) {
        await db.server_shadows.bulkPut(shadowsToPut)
      }

      const lastTable =
        page.changes.length > 0
          ? page.changes[page.changes.length - 1].table
          : (prevMeta.current_table ?? null)

      const nextMeta: SyncStateMeta = {
        last_seq: page.next_seq,
        data_version: page.data_version,
        last_sync_at: nowIso,
        initial_download_done: Boolean(
          prevMeta.initial_download_done || !page.has_more,
        ),
        total_estimated_rows: Math.max(
          page.last_seq,
          prevMeta.total_estimated_rows,
        ),
        downloaded_rows: Math.min(page.next_seq, page.last_seq),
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

  if (appliedCount > 0 || shadowedCount > 0 || dataVersionChanged) {
    notifyHospitalDbChanged(code)
  } else {
    notifyHospitalDbChanged(code)
  }

  return {
    appliedCount,
    shadowedCount,
    dataVersionChanged,
    previousDataVersion,
    clockWrong,
    deactivatedStaffIds,
  }
}

export interface SyncEngineSnapshot {
  hospitalCode: string
  online: boolean
  isLeader: boolean
  phase: 'idle' | 'sending' | 'receiving'
  lastSyncAt: string | null
  lastSeq: number
  serverLastSeq: number
  initialDownloadDone: boolean
  currentTable: string | null
  waitingCount: number
  problemCount: number
  staleOver4HoursCount: number
  clockWrong: boolean
  sessionExpiredStaffIds: string[]
  channelConnected: boolean
  dataVersionChanged: boolean
  lastError: string | null
}

export interface SyncEngineOptions {
  pullTransport?: PullChangesTransport
  pushTransport?: PushOpsTransport
  onRestoreDetected?: (
    previousVersion: number,
    serverVersion: number,
  ) => Promise<void>
  onStaffDeactivated?: (staffIds: string[]) => Promise<void>
  isPageVisible?: () => boolean
}

export class SyncEngine {
  readonly hospitalCode: string
  private readonly pullTransport: PullChangesTransport
  private readonly pushTransport?: PushOpsTransport
  private readonly onRestoreDetected?: SyncEngineOptions['onRestoreDetected']
  private readonly onStaffDeactivated?: SyncEngineOptions['onStaffDeactivated']
  private readonly isPageVisible: () => boolean

  private activeStaffId: string | null = null
  private clinicId: string | null = null
  private isLeader = false
  private channelConnected = false
  private debounceTimerId: ReturnType<typeof globalThis.setTimeout> | null =
    null
  private safetyTimerId: ReturnType<typeof globalThis.setInterval> | null = null
  private stopLeaderLock: (() => void) | null = null
  private syncInFlight: Promise<boolean> | null = null
  private realtimeUnsubscribe: (() => void) | null = null
  private scheduler: RetryBackoffScheduler
  private listeners = new Set<() => void>()

  private snapshot: SyncEngineSnapshot

  constructor(hospitalCode: string, options: SyncEngineOptions = {}) {
    this.hospitalCode = normalizeHospitalCode(hospitalCode)
    this.pullTransport = options.pullTransport ?? supabasePullTransport
    this.pushTransport = options.pushTransport
    this.onRestoreDetected = options.onRestoreDetected
    this.onStaffDeactivated = options.onStaffDeactivated
    this.isPageVisible =
      options.isPageVisible ??
      (() =>
        typeof document === 'undefined'
          ? true
          : document.visibilityState === 'visible')

    this.snapshot = {
      hospitalCode: this.hospitalCode,
      online: false,
      isLeader: false,
      phase: 'idle',
      lastSyncAt: null,
      lastSeq: 0,
      serverLastSeq: 0,
      initialDownloadDone: false,
      currentTable: null,
      waitingCount: 0,
      problemCount: 0,
      staleOver4HoursCount: 0,
      clockWrong: false,
      sessionExpiredStaffIds: [],
      channelConnected: false,
      dataVersionChanged: false,
      lastError: null,
    }

    this.scheduler = new RetryBackoffScheduler(() => this.runSyncCycle())
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): SyncEngineSnapshot => {
    return this.snapshot
  }

  private updateSnapshot(partial: Partial<SyncEngineSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial }
    for (const listener of this.listeners) {
      listener()
    }
  }

  async refreshCountsFromDb(): Promise<void> {
    const db = getHospitalDb(this.hospitalCode)
    const [syncEntry, clockEntry, activeOps, staffAuth] = await Promise.all([
      db.device_settings.get('sync'),
      db.device_settings.get('clock_check'),
      db.local_ops.where('status').anyOf(['pending', 'rejected']).toArray(),
      db.local_staff_auth.toArray(),
    ])
    const meta = syncEntry?.value as SyncStateMeta | undefined
    const clock = clockEntry?.value as { clock_wrong?: boolean } | undefined
    const nowMs = Date.now()
    const fourHoursMs = 4 * 60 * 60 * 1000

    let waitingCount = 0
    let problemCount = 0
    let staleOver4HoursCount = 0
    for (const op of activeOps) {
      if (op.status === 'pending') {
        waitingCount += 1
        const ageMs = nowMs - new Date(op.created_at).getTime()
        if (ageMs > fourHoursMs) {
          staleOver4HoursCount += 1
        }
      } else if (op.status === 'rejected') {
        problemCount += 1
      }
    }

    this.updateSnapshot({
      lastSyncAt: meta?.last_sync_at ?? null,
      lastSeq: meta?.last_seq ?? 0,
      serverLastSeq: meta?.total_estimated_rows ?? 0,
      initialDownloadDone: Boolean(meta?.initial_download_done),
      currentTable: meta?.current_table ?? null,
      waitingCount,
      problemCount,
      staleOver4HoursCount,
      clockWrong: Boolean(clock?.clock_wrong),
      sessionExpiredStaffIds: staffAuth
        .filter((s) => s.session_expired)
        .map((s) => s.staff_id),
    })
  }

  setActiveStaffId(staffId: string | null): void {
    const changed = this.activeStaffId !== staffId
    this.activeStaffId = staffId
    if (changed && this.isLeader) {
      this.reconnectRealtimeIfReady()
    }
  }

  setClinicId(clinicId: string | null): void {
    const changed = this.clinicId !== clinicId
    this.clinicId = clinicId
    if (changed && this.isLeader) {
      this.reconnectRealtimeIfReady()
    }
  }

  setChannelConnected(connected: boolean): void {
    if (this.channelConnected === connected) return
    this.channelConnected = connected
    this.updateSnapshot({ channelConnected: connected })
    if (this.safetyTimerId !== null) {
      this.startSafetyTimer()
    }
  }

  handleRealtimeSignal = (_seq?: number): void => {
    if (this.debounceTimerId !== null) return
    this.debounceTimerId = globalThis.setTimeout(() => {
      this.debounceTimerId = null
      void this.triggerSyncNow()
    }, REALTIME_DEBOUNCE_MS)
  }

  startSafetyTimer(): void {
    if (this.safetyTimerId !== null) {
      globalThis.clearInterval(this.safetyTimerId)
      this.safetyTimerId = null
    }
    const intervalMs = this.channelConnected
      ? SAFETY_POLL_CONNECTED_MS
      : SAFETY_POLL_DISCONNECTED_MS
    this.safetyTimerId = globalThis.setInterval(() => {
      if (!this.isPageVisible()) return
      void this.triggerSyncNow()
    }, intervalMs)
  }

  start(): void {
    if (this.stopLeaderLock) return
    void this.refreshCountsFromDb()
    this.stopLeaderLock = startSyncLeaderLock(
      this.hospitalCode,
      async (signal) => {
        this.isLeader = true
        this.updateSnapshot({ isLeader: true })
        this.startSafetyTimer()
        this.reconnectRealtimeIfReady()

        const onOnline = () => void this.triggerSyncNow()
        const onOffline = () => this.updateSnapshot({ online: false })
        const onVisible = () => {
          if (this.isPageVisible()) {
            void this.triggerSyncNow()
          }
        }
        if (typeof window !== 'undefined') {
          window.addEventListener('online', onOnline)
          window.addEventListener('offline', onOffline)
        }
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', onVisible)
        }

        void this.triggerSyncNow()

        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          signal.addEventListener('abort', () => resolve(), { once: true })
        })

        if (typeof window !== 'undefined') {
          window.removeEventListener('online', onOnline)
          window.removeEventListener('offline', onOffline)
        }
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisible)
        }
        this.cleanupLeaderResources()
      },
    )
  }

  stop(): void {
    this.stopLeaderLock?.()
    this.stopLeaderLock = null
    this.cleanupLeaderResources()
  }

  private cleanupLeaderResources(): void {
    this.isLeader = false
    this.channelConnected = false
    this.scheduler.dispose()
    if (this.debounceTimerId !== null) {
      globalThis.clearTimeout(this.debounceTimerId)
      this.debounceTimerId = null
    }
    if (this.safetyTimerId !== null) {
      globalThis.clearInterval(this.safetyTimerId)
      this.safetyTimerId = null
    }
    this.realtimeUnsubscribe?.()
    this.realtimeUnsubscribe = null
    this.updateSnapshot({ isLeader: false, channelConnected: false })
  }

  private reconnectRealtimeIfReady(): void {
    this.realtimeUnsubscribe?.()
    this.realtimeUnsubscribe = null
    if (!this.clinicId || !this.activeStaffId) {
      this.setChannelConnected(false)
      return
    }
    try {
      const client = getStaffSupabaseClient(
        this.hospitalCode,
        this.activeStaffId,
      )
      const ch = client.channel(`clinic:${this.clinicId}`, {
        config: { private: true },
      })
      ch.on('broadcast', { event: 'clinic_change' }, (msg) => {
        const seq =
          typeof msg.payload?.seq === 'number' ? msg.payload.seq : undefined
        this.handleRealtimeSignal(seq)
      }).subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          this.setChannelConnected(true)
        } else if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          this.setChannelConnected(false)
        }
      })
      this.realtimeUnsubscribe = () => {
        this.setChannelConnected(false)
        void client.removeChannel(ch)
      }
    } catch {
      this.setChannelConnected(false)
    }
  }

  async triggerSyncNow(): Promise<boolean> {
    if (this.syncInFlight) return this.syncInFlight
    const promise = this.runSyncCycle().finally(() => {
      if (this.syncInFlight === promise) {
        this.syncInFlight = null
      }
    })
    this.syncInFlight = promise
    return promise
  }

  async waitForIdle(): Promise<void> {
    while (this.syncInFlight) {
      await this.syncInFlight
    }
  }

  async pullUntilCaughtUp(staffId: string): Promise<boolean> {
    const db = getHospitalDb(this.hospitalCode)
    this.updateSnapshot({ phase: 'receiving', lastError: null })

    while (true) {
      const syncEntry = await db.device_settings.get('sync')
      const sinceSeq =
        (syncEntry?.value as SyncStateMeta | undefined)?.last_seq ?? 0

      const res = await this.pullTransport({
        hospitalCode: this.hospitalCode,
        staffId,
        sinceSeq,
        limit: PULL_PAGE_LIMIT,
      })

      if (res.kind === 'auth_ended') {
        this.updateSnapshot({
          online: true,
          phase: 'idle',
          lastError: res.reason,
        })
        await this.refreshCountsFromDb()
        return false
      }

      if (res.kind === 'transient_error') {
        this.updateSnapshot({
          online: false,
          phase: 'idle',
          lastError: res.reason,
        })
        await this.refreshCountsFromDb()
        return false
      }

      const applied = await applyPullPage(this.hospitalCode, res.data)

      if (applied.dataVersionChanged && applied.previousDataVersion !== null) {
        this.updateSnapshot({
          online: true,
          dataVersionChanged: true,
          phase: 'idle',
        })
        if (this.onRestoreDetected) {
          await this.onRestoreDetected(
            applied.previousDataVersion,
            res.data.data_version,
          )
        }
        await this.refreshCountsFromDb()
        return true
      }

      if (applied.deactivatedStaffIds.length > 0 && this.onStaffDeactivated) {
        await this.onStaffDeactivated(applied.deactivatedStaffIds)
      }

      this.updateSnapshot({
        online: true,
        lastSeq: res.data.next_seq,
        serverLastSeq: res.data.last_seq,
        initialDownloadDone:
          !res.data.has_more || this.snapshot.initialDownloadDone,
      })
      await this.refreshCountsFromDb()

      if (!res.data.has_more) {
        await clearLaterFlagsAfterPull(this.hospitalCode)
        return true
      }
    }
  }

  private async maybeReplenishPatientNumbers(staffId: string): Promise<void> {
    const db = getHospitalDb(this.hospitalCode)
    const authRec = await db.local_staff_auth.get(staffId)
    if (!authRec || authRec.session_expired) return
    const entry = await db.device_settings.get('reserved_numbers')
    const current = (entry?.value as ReservedNumbersState | undefined) ?? {
      patient: [],
      visit: [],
    }
    if (current.patient.length >= 100) return

    const res = await callStaffRpc<{ start: number; end: number }>(
      this.hospitalCode,
      staffId,
      'reserve_numbers',
      {
        p_hospital_code: this.hospitalCode,
        p_kind: 'patient',
        p_count: 200,
      },
      PULL_TIMEOUT_MS,
    )
    if (res.kind !== 'ok' || !res.data) return

    await db.transaction('rw', db.device_settings, async () => {
      const latest = ((await db.device_settings.get('reserved_numbers'))
        ?.value as ReservedNumbersState | undefined) ?? {
        patient: [],
        visit: [],
      }
      const existingSet = new Set(latest.patient)
      for (let n = res.data.start; n <= res.data.end; n++) {
        if (!existingSet.has(n)) {
          latest.patient.push(n)
        }
      }
      await db.device_settings.put({ key: 'reserved_numbers', value: latest })
    })
  }

  private async runSyncCycle(): Promise<boolean> {
    await this.refreshCountsFromDb()

    let staffId = this.activeStaffId
    if (!staffId) {
      const db = getHospitalDb(this.hospitalCode)
      const latest = await db.local_staff_auth
        .orderBy('last_unlocked_at')
        .reverse()
        .first()
      staffId = latest?.staff_id ?? null
    }
    if (!staffId) {
      this.updateSnapshot({ phase: 'idle' })
      return true
    }

    this.updateSnapshot({ phase: 'sending' })
    const pushRes = await flushPendingOps(this.hospitalCode, this.pushTransport)
    if (pushRes.transientFailed) {
      this.updateSnapshot({ online: false, phase: 'idle' })
      await this.refreshCountsFromDb()
      return false
    }

    const pullOk = await this.pullUntilCaughtUp(staffId)
    if (!pullOk) return false

    if (pushRes.laterCount > 0) {
      await flushPendingOps(this.hospitalCode, this.pushTransport)
    }

    await this.maybeReplenishPatientNumbers(staffId)

    this.updateSnapshot({ phase: 'idle', online: true })
    await this.refreshCountsFromDb()
    return true
  }
}

const syncEngines = new Map<string, SyncEngine>()

export function getHospitalSyncEngine(
  code: string,
  options?: SyncEngineOptions,
): SyncEngine {
  const normalized = normalizeHospitalCode(code)
  let engine = syncEngines.get(normalized)
  if (!engine) {
    engine = new SyncEngine(normalized, options)
    syncEngines.set(normalized, engine)
  }
  return engine
}

export function disposeHospitalSyncEngine(code: string): void {
  const normalized = normalizeHospitalCode(code)
  const engine = syncEngines.get(normalized)
  if (engine) {
    engine.stop()
    syncEngines.delete(normalized)
  }
}

export function useSyncSnapshot(code: string): SyncEngineSnapshot {
  const engine = getHospitalSyncEngine(code)
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot)
}
