import { useSyncExternalStore } from 'react'
import { normalizeHospitalCode } from '@/config/hospital'
import {
  getHospitalDb,
  subscribeHospitalDbChanges,
  subscribeOpSaved,
} from '@/db/database'
import { startSyncLeaderLock } from '@/db/locks'
import type { ReservedNumbersState, SyncStateMeta } from '@/db/types'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import { flushPendingBrandFiles } from '@/sync/brandUpload'
import {
  callStaffRpc,
  deactivateStaffLocally,
  ensureFreshStaffSession,
  getStaffSupabaseClient,
  isStaffInactiveReason,
  readStoredStaffSession,
} from '@/sync/client'
import { flushLocalAppErrors } from '@/sync/errors'
import {
  PULL_PAGE_LIMIT,
  PULL_TIMEOUT_MS,
  applyPullPage,
  supabasePullTransport,
  type ApplyPullOutcome,
  type PullChangeItem,
  type PullChangesResponse,
  type PullChangesTransport,
  type PullChangesTransportResult,
} from '@/sync/pullApply'
import {
  getActiveRestoreJob,
  performDatabaseRestore,
  pruneOldSentOps,
} from '@/sync/restore'
import {
  RetryBackoffScheduler,
  clearLaterFlagsAfterPull,
  flushPendingOps,
  type PushOpsTransport,
} from '@/sync/sender'

export {
  PULL_PAGE_LIMIT,
  PULL_TIMEOUT_MS,
  applyPullPage,
  supabasePullTransport,
  type ApplyPullOutcome,
  type PullChangeItem,
  type PullChangesResponse,
  type PullChangesTransport,
  type PullChangesTransportResult,
}
export const REALTIME_DEBOUNCE_MS = 1000
export const SAFETY_POLL_CONNECTED_MS = 5 * 60 * 1000
export const SAFETY_POLL_DISCONNECTED_MS = 60 * 1000

export interface SyncEngineSnapshot {
  hospitalCode: string
  /** True only while the last contact with the server worked. */
  online: boolean
  /** False until the first contact with the server has worked or failed. */
  contactTried: boolean
  isLeader: boolean
  phase: 'idle' | 'sending' | 'receiving'
  lastSyncAt: string | null
  lastSeq: number
  serverLastSeq: number
  initialDownloadDone: boolean
  currentTable: string | null
  waitingCount: number
  problemCount: number
  deactivatedOpsCount: number
  staleOver4HoursCount: number
  clockWrong: boolean
  needsLogin: boolean
  sessionExpiredStaffIds: string[]
  channelConnected: boolean
  dataVersionChanged: boolean
  updateNeeded: boolean
  lastError: string | null
}

export interface SyncEngineOptions {
  pullTransport?: PullChangesTransport
  pushTransport?: PushOpsTransport
  onRestoreDetected?: (
    previousVersion: number,
    serverVersion: number,
  ) => Promise<void>
  onStaffDeactivated?: (staffIds: string[]) => void | Promise<void>
  isPageVisible?: () => boolean
}

export class SyncEngine {
  readonly hospitalCode: string
  private pullTransport: PullChangesTransport
  private pushTransport?: PushOpsTransport
  private onRestoreDetected?: SyncEngineOptions['onRestoreDetected']
  private onStaffDeactivated?: SyncEngineOptions['onStaffDeactivated']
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
  private realtimeConnectSeq = 0
  private started = false
  private stopped = false
  private syncRequestedAgain = false
  private lastKnownWaitingCount = 0
  private saveSyncTimerId: ReturnType<typeof globalThis.setTimeout> | null =
    null
  private syncChannel: BroadcastChannel | null = null
  private syncChannelListener: ((ev: MessageEvent) => void) | null = null
  private unsubDbChanges: (() => void) | null = null
  private unsubOpSaved: (() => void) | null = null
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
      contactTried: false,
      isLeader: false,
      phase: 'idle',
      lastSyncAt: null,
      lastSeq: 0,
      serverLastSeq: 0,
      initialDownloadDone: false,
      currentTable: null,
      waitingCount: 0,
      problemCount: 0,
      deactivatedOpsCount: 0,
      staleOver4HoursCount: 0,
      clockWrong: false,
      needsLogin: false,
      sessionExpiredStaffIds: [],
      channelConnected: false,
      dataVersionChanged: false,
      updateNeeded: false,
      lastError: null,
    }

    this.scheduler = new RetryBackoffScheduler(() => this.runSyncCycle())
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setHandlers(
    options: Pick<
      SyncEngineOptions,
      'onRestoreDetected' | 'onStaffDeactivated'
    >,
  ): void {
    if (options.onRestoreDetected !== undefined) {
      this.onRestoreDetected = options.onRestoreDetected
    }
    if (options.onStaffDeactivated !== undefined) {
      this.onStaffDeactivated = options.onStaffDeactivated
    }
  }

  getSnapshot = (): SyncEngineSnapshot => {
    return this.snapshot
  }

  private updateSnapshotLocal(partial: Partial<SyncEngineSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
      contactTried:
        partial.contactTried ??
        (this.snapshot.contactTried || partial.online !== undefined),
    }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private extractLeaderSnapshot(
    source: SyncEngineSnapshot = this.snapshot,
  ): Partial<SyncEngineSnapshot> {
    return {
      online: source.online,
      contactTried: source.contactTried,
      phase: source.phase,
      lastSyncAt: source.lastSyncAt,
      lastSeq: source.lastSeq,
      serverLastSeq: source.serverLastSeq,
      initialDownloadDone: source.initialDownloadDone,
      currentTable: source.currentTable,
      channelConnected: source.channelConnected,
      dataVersionChanged: source.dataVersionChanged,
      updateNeeded: source.updateNeeded,
      lastError: source.lastError,
      needsLogin: source.needsLogin,
    }
  }

  private updateSnapshot(partial: Partial<SyncEngineSnapshot>): void {
    this.updateSnapshotLocal(partial)
    if (this.isLeader && !this.stopped && this.syncChannel) {
      const leaderPartial: Partial<SyncEngineSnapshot> = {}
      const keys = Object.keys(
        this.extractLeaderSnapshot(this.snapshot),
      ) as Array<keyof SyncEngineSnapshot>
      let hasLeaderField = false
      for (const k of keys) {
        if (k in partial) {
          ;(leaderPartial as Record<string, unknown>)[k] = partial[k]
          hasLeaderField = true
        }
      }
      if (hasLeaderField) {
        try {
          this.syncChannel.postMessage({
            type: 'leader-snapshot',
            partial: leaderPartial,
          })
        } catch {
          // Ignore closed channel
        }
      }
    }
  }

  private ensureSyncChannel(): void {
    if (this.syncChannel || typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(`mpg-carehub:sync-cmd:${this.hospitalCode}`)
    const listener = (ev: MessageEvent) => {
      if (this.stopped) return
      const msg = ev.data as
        | { type: 'request-sync'; immediate?: boolean }
        | { type: 'request-snapshot' }
        | { type: 'leader-snapshot'; partial: Partial<SyncEngineSnapshot> }
        | undefined
      if (!msg) return
      if (msg.type === 'request-sync') {
        if (this.isLeader) {
          if (msg.immediate) {
            void this.triggerSyncNow()
          } else {
            this.requestSaveSync()
          }
        }
      } else if (msg.type === 'request-snapshot') {
        if (this.isLeader && this.syncChannel) {
          try {
            this.syncChannel.postMessage({
              type: 'leader-snapshot',
              partial: this.extractLeaderSnapshot(),
            })
          } catch {
            // Ignore closed channel
          }
        }
      } else if (msg.type === 'leader-snapshot') {
        if (this.started && !this.isLeader && msg.partial) {
          const safePartial = { ...msg.partial }
          delete safePartial.isLeader
          this.updateSnapshotLocal(safePartial)
        }
      }
    }
    ch.addEventListener('message', listener)
    this.syncChannel = ch
    this.syncChannelListener = listener
  }

  async refreshCountsFromDb(
    extra?: Partial<SyncEngineSnapshot>,
  ): Promise<void> {
    const db = getHospitalDb(this.hospitalCode)
    const [syncEntry, clockEntry, activeOps, staffAuth, staffRows] =
      await Promise.all([
        db.device_settings.get('sync'),
        db.device_settings.get('clock_check'),
        db.local_ops.where('status').anyOf(['pending', 'rejected']).toArray(),
        db.local_staff_auth.toArray(),
        db.staff.toArray(),
      ])
    const meta = syncEntry?.value as SyncStateMeta | undefined
    const clock = clockEntry?.value as { clock_wrong?: boolean } | undefined
    const nowMs = Date.now()
    const fourHoursMs = 4 * 60 * 60 * 1000
    const staffById = new Map(staffRows.map((s) => [s.id, s]))
    const authIds = new Set(staffAuth.map((s) => s.staff_id))

    let waitingCount = 0
    let problemCount = 0
    let deactivatedOpsCount = 0
    let staleOver4HoursCount = 0
    for (const op of activeOps) {
      if (op.status === 'pending') {
        waitingCount += 1
        if (
          staffById.get(op.maker_staff_id)?.active === false ||
          !authIds.has(op.maker_staff_id)
        ) {
          deactivatedOpsCount += 1
        }
        const ageMs = nowMs - new Date(op.created_at).getTime()
        if (ageMs > fourHoursMs) {
          staleOver4HoursCount += 1
        }
      } else if (op.status === 'rejected') {
        problemCount += 1
      }
    }

    const sessionExpiredStaffIds = staffAuth
      .filter((s) => s.session_expired)
      .map((s) => s.staff_id)
    const hasWorkingAuth = staffAuth.some((s) => !s.session_expired)
    const computedNeedsLogin = staffAuth.length > 0 && !hasWorkingAuth

    const prevWaitingCount = this.lastKnownWaitingCount
    this.lastKnownWaitingCount = waitingCount

    this.updateSnapshot({
      lastSyncAt: meta?.last_sync_at ?? null,
      lastSeq: meta?.last_seq ?? 0,
      serverLastSeq: meta?.total_estimated_rows ?? 0,
      initialDownloadDone: Boolean(meta?.initial_download_done),
      currentTable: meta?.current_table ?? null,
      waitingCount,
      problemCount,
      deactivatedOpsCount,
      staleOver4HoursCount,
      clockWrong: Boolean(clock?.clock_wrong),
      needsLogin: extra?.needsLogin ?? computedNeedsLogin,
      sessionExpiredStaffIds,
      ...extra,
    })

    // Stage 3 Step 1.2: when the leader detects a new waiting op in local DB (e.g. from a closed second window),
    // schedule sending automatically after a brief UI breather.
    if (
      this.started &&
      this.isLeader &&
      !this.stopped &&
      waitingCount > prevWaitingCount &&
      waitingCount > 0 &&
      !this.syncInFlight
    ) {
      this.requestSaveSync()
    }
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
    this.started = true
    this.stopped = false
    this.ensureSyncChannel()
    if (!this.unsubDbChanges) {
      this.unsubDbChanges = subscribeHospitalDbChanges(
        this.hospitalCode,
        () => {
          if (!this.stopped) {
            void this.refreshCountsFromDb()
          }
        },
      )
    }
    this.unsubOpSaved ??= subscribeOpSaved(this.hospitalCode, () =>
      this.requestSaveSync(),
    )
    if (this.stopLeaderLock) return
    if (!this.isLeader && this.syncChannel) {
      try {
        this.syncChannel.postMessage({ type: 'request-snapshot' })
      } catch {
        // Ignore closed channel
      }
    }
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
    this.stopped = true
    this.started = false
    this.syncRequestedAgain = false
    this.stopLeaderLock?.()
    this.stopLeaderLock = null
    this.unsubDbChanges?.()
    this.unsubDbChanges = null
    this.unsubOpSaved?.()
    this.unsubOpSaved = null
    if (this.syncChannel && this.syncChannelListener) {
      this.syncChannel.removeEventListener('message', this.syncChannelListener)
    }
    try {
      this.syncChannel?.close()
    } catch {
      // Ignore closed channel
    }
    this.syncChannel = null
    this.syncChannelListener = null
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
    if (this.saveSyncTimerId !== null) {
      globalThis.clearTimeout(this.saveSyncTimerId)
      this.saveSyncTimerId = null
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
    this.realtimeConnectSeq += 1
    const seq = this.realtimeConnectSeq
    this.realtimeUnsubscribe?.()
    this.realtimeUnsubscribe = null
    if (!this.clinicId || !this.activeStaffId) {
      this.setChannelConnected(false)
      return
    }
    const staffId = this.activeStaffId
    const clinicId = this.clinicId
    const subscribeWithToken = async () => {
      try {
        const stored = readStoredStaffSession(this.hospitalCode, staffId)
        let accessToken = stored?.access_token ?? null
        const expiresAtMs = (stored?.expires_at ?? 0) * 1000
        if (
          !accessToken ||
          (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000)
        ) {
          const ensured = await ensureFreshStaffSession(
            this.hospitalCode,
            staffId,
          )
          if (ensured.ok) {
            accessToken = ensured.session.access_token
          }
        }
        if (this.stopped || seq !== this.realtimeConnectSeq) return

        const client = getStaffSupabaseClient(this.hospitalCode, staffId)
        if (accessToken) {
          await client.realtime.setAuth(accessToken)
        }
        if (this.stopped || seq !== this.realtimeConnectSeq) return

        const ch = client.channel(`clinic:${clinicId}`, {
          config: { private: true },
        })
        ch.on('broadcast', { event: 'clinic_change' }, (msg) => {
          const changeSeq =
            typeof msg.payload?.seq === 'number' ? msg.payload.seq : undefined
          this.handleRealtimeSignal(changeSeq)
        }).subscribe((status) => {
          if (this.stopped || seq !== this.realtimeConnectSeq) return
          const wasConnected = this.channelConnected
          if (status === 'SUBSCRIBED') {
            this.setChannelConnected(true)
            // Fetch what was missed while the live connection was away.
            if (!wasConnected) void this.triggerSyncNow()
          } else if (
            status === 'CHANNEL_ERROR' ||
            status === 'TIMED_OUT' ||
            status === 'CLOSED'
          ) {
            this.setChannelConnected(false)
            // Find out at once whether the server can still be reached.
            if (wasConnected) void this.triggerSyncNow()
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
    void subscribeWithToken()
  }

  /**
   * Called immediately when a form saves a change:
   * - non-leader asks leader via BroadcastChannel at t=0ms (even if window closes right after)
   * - leader delays slightly (~220ms) before starting the network cycle so 4x-CPU UI paint completes cleanly.
   */
  requestSaveSync(): void {
    if (this.stopped) return
    if (this.started && !this.isLeader) {
      this.ensureSyncChannel()
      try {
        this.syncChannel?.postMessage({
          type: 'request-sync',
          immediate: false,
        })
      } catch {
        // Ignore closed channel
      }
      void this.refreshCountsFromDb()
      return
    }
    if (this.saveSyncTimerId !== null) return
    this.saveSyncTimerId = globalThis.setTimeout(() => {
      this.saveSyncTimerId = null
      if (!this.stopped) {
        void this.triggerSyncNow()
      }
    }, 220)
  }

  async triggerSyncNow(): Promise<boolean> {
    if (this.stopped) return false
    if (this.started && !this.isLeader) {
      this.ensureSyncChannel()
      try {
        this.syncChannel?.postMessage({
          type: 'request-sync',
          immediate: true,
        })
      } catch {
        // Ignore closed channel
      }
      await this.refreshCountsFromDb()
      return false
    }
    if (this.syncInFlight) {
      this.syncRequestedAgain = true
      return this.syncInFlight
    }
    this.syncRequestedAgain = false
    const runLoop = async (): Promise<boolean> => {
      let ok = await this.runSyncCycle()
      while (this.syncRequestedAgain && !this.stopped) {
        this.syncRequestedAgain = false
        ok = await this.runSyncCycle()
      }
      this.syncRequestedAgain = false
      return ok
    }
    const promise = runLoop().finally(() => {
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
    return (await this.pullUntilCaughtUpInternal(staffId, false)) === 'ok'
  }

  private async pullUntilCaughtUpInternal(
    staffId: string,
    skipFinalRefresh = false,
  ): Promise<'ok' | 'transient_error' | 'auth_ended'> {
    const db = getHospitalDb(this.hospitalCode)
    // Item 7: Never download hospital data before this device has chosen its kind
    // (computer vs. store_phone), otherwise a store phone downloads patients first.
    const computerEntry = await db.device_settings.get('computer')
    if (!computerEntry?.value) {
      return 'ok'
    }
    this.updateSnapshot({ phase: 'receiving', lastError: null })

    let pageCount = 0
    while (true) {
      if (this.stopped) {
        return 'transient_error'
      }
      const syncEntry = await db.device_settings.get('sync')
      const sinceSeq =
        (syncEntry?.value as SyncStateMeta | undefined)?.last_seq ?? 0
      const isInitialPull = !(syncEntry?.value as SyncStateMeta | undefined)
        ?.initial_download_done

      const res = await this.pullTransport({
        hospitalCode: this.hospitalCode,
        staffId,
        sinceSeq,
        limit: PULL_PAGE_LIMIT,
      })

      if (this.stopped) {
        return 'transient_error'
      }

      if (res.kind === 'auth_ended') {
        if (isStaffInactiveReason(res.reason)) {
          await deactivateStaffLocally(this.hospitalCode, [staffId])
          await this.onStaffDeactivated?.([staffId])
        } else {
          await db.local_staff_auth.update(staffId, { session_expired: true })
        }
        await this.refreshCountsFromDb({
          online: false,
          phase: 'idle',
          lastError: res.reason,
        })
        return 'auth_ended'
      }

      if (res.kind === 'transient_error') {
        await this.refreshCountsFromDb({
          online: false,
          phase: 'idle',
          lastError: res.reason,
        })
        if (!this.stopped) {
          this.scheduler.schedule()
        }
        return 'transient_error'
      }

      pageCount += 1
      const skipNotify =
        isInitialPull && res.data.has_more && pageCount % 10 !== 0
      const applied = await applyPullPage(this.hospitalCode, res.data, {
        deferInitialDownloadDone: true,
        skipNotify,
      })

      if (applied.dataVersionChanged && applied.previousDataVersion !== null) {
        this.updateSnapshot({
          online: true,
          dataVersionChanged: true,
          phase: 'receiving',
        })
        const restored = await performDatabaseRestore({
          hospitalCode: this.hospitalCode,
          newDataVersion: res.data.data_version,
          activeStaffId: staffId,
          shouldAbort: () => this.stopped,
          pushTransport: this.pushTransport,
          pullTransport: this.pullTransport,
        })
        if (this.stopped) return 'transient_error'
        if (this.onRestoreDetected) {
          await this.onRestoreDetected(
            applied.previousDataVersion,
            res.data.data_version,
          )
        }
        await this.refreshCountsFromDb({
          dataVersionChanged: !restored,
          phase: 'idle',
          online: restored,
          needsLogin: false,
        })
        if (!restored && !this.stopped) {
          this.scheduler.schedule()
        }
        return restored ? 'ok' : 'transient_error'
      }

      if (applied.deactivatedStaffIds.length > 0 && this.onStaffDeactivated) {
        await this.onStaffDeactivated(applied.deactivatedStaffIds)
      }

      if (applied.unknownTableSeen) {
        await this.refreshCountsFromDb({
          online: true,
          needsLogin: false,
          updateNeeded: true,
          phase: 'idle',
        })
        return 'ok'
      }

      if (res.data.has_more || !skipFinalRefresh) {
        await this.refreshCountsFromDb({
          online: true,
          needsLogin: false,
          lastSeq: res.data.next_seq,
          serverLastSeq: res.data.last_seq,
          initialDownloadDone: this.snapshot.initialDownloadDone,
        })
      }

      if (!res.data.has_more) {
        const db = getHospitalDb(this.hospitalCode)
        const syncEntry = await db.device_settings.get('sync')
        const syncMeta = syncEntry?.value as SyncStateMeta | undefined
        if (syncMeta && !syncMeta.initial_download_done) {
          await backfillVisitTotalsIfPending(this.hospitalCode)
          await db.device_settings.put({
            key: 'sync',
            value: { ...syncMeta, initial_download_done: true },
          })
          await this.refreshCountsFromDb({
            online: true,
            needsLogin: false,
            lastSeq: res.data.next_seq,
            serverLastSeq: res.data.last_seq,
            initialDownloadDone: true,
          })
        }
        await clearLaterFlagsAfterPull(this.hospitalCode)
        return 'ok'
      }
    }
  }

  private async maybeReplenishPatientNumbers(staffId: string): Promise<void> {
    const db = getHospitalDb(this.hospitalCode)
    const computerEntry = await db.device_settings.get('computer')
    if (!computerEntry?.value) return
    if (
      (computerEntry.value as { device_kind?: string }).device_kind ===
      'store_phone'
    ) {
      return
    }
    const authRec = await db.local_staff_auth.get(staffId)
    if (!authRec || authRec.session_expired) return
    const entry = await db.device_settings.get('reserved_numbers')
    const current = (entry?.value as ReservedNumbersState | undefined) ?? {
      patient: [],
      visit: [],
    }
    if (current.patient.length < 100) {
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
      if (res.kind === 'ok' && res.data) {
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
          await db.device_settings.put({
            key: 'reserved_numbers',
            value: latest,
          })
        })
      }
    }

    const afterPatient = ((await db.device_settings.get('reserved_numbers'))
      ?.value as ReservedNumbersState | undefined) ?? { patient: [], visit: [] }
    if (afterPatient.visit.length < 100) {
      const res = await callStaffRpc<{ start: number; end: number }>(
        this.hospitalCode,
        staffId,
        'reserve_numbers',
        {
          p_hospital_code: this.hospitalCode,
          p_kind: 'visit',
          p_count: 200,
        },
        PULL_TIMEOUT_MS,
      )
      if (res.kind === 'ok' && res.data) {
        await db.transaction('rw', db.device_settings, async () => {
          const latest = ((await db.device_settings.get('reserved_numbers'))
            ?.value as ReservedNumbersState | undefined) ?? {
            patient: [],
            visit: [],
          }
          const existingSet = new Set(latest.visit)
          for (let n = res.data.start; n <= res.data.end; n++) {
            if (!existingSet.has(n)) {
              latest.visit.push(n)
            }
          }
          await db.device_settings.put({
            key: 'reserved_numbers',
            value: latest,
          })
        })
      }
    }
  }

  private async getReceiveCandidates(): Promise<string[]> {
    const db = getHospitalDb(this.hospitalCode)
    const allAuth = await db.local_staff_auth
      .orderBy('last_unlocked_at')
      .reverse()
      .toArray()
    const valid = allAuth.filter((s) => !s.session_expired)
    const ordered: string[] = []
    if (this.activeStaffId) {
      const preferred = valid.find((s) => s.staff_id === this.activeStaffId)
      if (preferred) {
        ordered.push(preferred.staff_id)
      } else if (allAuth.length === 0) {
        const staffRow = await db.staff.get(this.activeStaffId)
        if (!staffRow || staffRow.active) {
          ordered.push(this.activeStaffId)
        }
      }
    }
    for (const s of valid) {
      if (!ordered.includes(s.staff_id)) {
        ordered.push(s.staff_id)
      }
    }
    return ordered
  }

  private async runSyncCycle(): Promise<boolean> {
    if (this.stopped) return false
    await this.refreshCountsFromDb()
    if (this.stopped) return false

    const initialCandidates = await this.getReceiveCandidates()
    if (initialCandidates.length === 0) {
      const db = getHospitalDb(this.hospitalCode)
      const count = await db.local_staff_auth.count()
      await this.refreshCountsFromDb({
        phase: 'idle',
        online: false,
        needsLogin: count > 0,
      })
      return count === 0
    }

    const restoreStaffId = initialCandidates[0]
    // Resume any interrupted database restore job before normal sending/pulling
    const activeRestore = await getActiveRestoreJob(this.hospitalCode)
    if (activeRestore) {
      this.updateSnapshot({ phase: 'receiving', dataVersionChanged: true })
      const restored = await performDatabaseRestore({
        hospitalCode: this.hospitalCode,
        newDataVersion: activeRestore.target_data_version,
        activeStaffId: restoreStaffId,
        shouldAbort: () => this.stopped,
        pushTransport: this.pushTransport,
        pullTransport: this.pullTransport,
      })
      if (this.stopped) return false
      if (!restored) {
        await this.refreshCountsFromDb({ online: false, phase: 'idle' })
        if (!this.stopped) this.scheduler.schedule()
        return false
      }
      this.updateSnapshot({ dataVersionChanged: false })
    }

    if (this.stopped) return false
    this.updateSnapshot({ phase: 'sending' })
    const pushRes = await flushPendingOps(this.hospitalCode, this.pushTransport)
    if (pushRes.deactivatedStaffIds.length > 0 && this.onStaffDeactivated) {
      await this.onStaffDeactivated(pushRes.deactivatedStaffIds)
    }
    if (this.stopped) return false
    if (pushRes.transientFailed) {
      await this.refreshCountsFromDb({ online: false, phase: 'idle' })
      if (!this.stopped) this.scheduler.schedule()
      return false
    }

    const receiveCandidates = await this.getReceiveCandidates()
    let winningStaffId: string | null = null
    for (const candId of receiveCandidates) {
      if (this.stopped) return false
      const outcome = await this.pullUntilCaughtUpInternal(candId, true)
      if (outcome === 'ok') {
        winningStaffId = candId
        break
      }
      if (outcome === 'transient_error') {
        return false
      }
    }

    if (this.stopped) return false
    if (!winningStaffId) {
      const db = getHospitalDb(this.hospitalCode)
      const count = await db.local_staff_auth.count()
      await this.refreshCountsFromDb({
        phase: 'idle',
        online: false,
        needsLogin: count > 0,
      })
      return false
    }

    if (pushRes.laterCount > 0) {
      const secondPush = await flushPendingOps(
        this.hospitalCode,
        this.pushTransport,
      )
      if (
        secondPush.deactivatedStaffIds.length > 0 &&
        this.onStaffDeactivated
      ) {
        await this.onStaffDeactivated(secondPush.deactivatedStaffIds)
      }
    }

    if (this.stopped) return false
    this.scheduler.reset()
    await this.refreshCountsFromDb({
      phase: 'idle',
      online: true,
      needsLogin: false,
    })
    if (this.stopped) return false
    await this.maybeReplenishPatientNumbers(winningStaffId)
    await flushPendingBrandFiles(this.hospitalCode, winningStaffId)
    await flushLocalAppErrors(this.hospitalCode, winningStaffId)
    await pruneOldSentOps(this.hospitalCode)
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
  } else if (options) {
    engine.setHandlers(options)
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
