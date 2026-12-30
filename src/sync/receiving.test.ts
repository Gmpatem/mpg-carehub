import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { PatientRecord } from '@/db/types'
import { enqueueAndApplyOp } from '@/sync/localApply'
import {
  SyncEngine,
  type PullChangesTransport,
  applyPullPage,
} from '@/sync/receiver'

const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const DEVICE_ID = '20000000-0000-4000-8000-000000000001'
const CASHIER_1 = {
  staffId: '30000000-0000-4000-8000-000000000001',
  userId: '31000000-0000-4000-8000-000000000001',
  username: 'cashier1',
  fullName: 'Mercy Abanda',
}

function makePatientRow(id: string, seq: number, name: string): PatientRecord {
  return {
    id,
    clinic_id: CLINIC_ID,
    patient_number: `P-${String(seq).padStart(4, '0')}`,
    full_name: name,
    phone: null,
    sex: 'female',
    birth_date: null,
    birth_date_is_estimated: false,
    is_unknown_patient: false,
    address: 'Server Address',
    next_of_kin: null,
    created_by: CASHIER_1.staffId,
    created_at: '2026-12-24T08:00:00.000Z',
    seq,
  }
}

describe('Stage 2b Step 5: Receiving engine', () => {
  beforeEach(async () => {
    const db = getHospitalDb('recv-test')
    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        device_kind: 'computer',
      },
    })
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: {
        patient: Array.from({ length: 150 }, (_, i) => i + 1),
        visit: Array.from({ length: 150 }, (_, i) => i + 1),
      },
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    await deleteHospitalDb('recv-test')
  })

  it('never overwrites a waiting local change, stores server shadow beside it, and clears pending only when pull seq reaches op seq', async () => {
    const db = getHospitalDb('recv-test')
    const pId = '44444444-4444-4444-8444-444444444444'
    await db.patients.put(makePatientRow(pId, 10, 'Initial Server Name'))

    // Local pending update
    const op = await enqueueAndApplyOp('recv-test', {
      type: 'patient.update',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        id: pId,
        full_name: 'Local Waiting Name',
      },
    })

    // Another computer updated the same patient on server (seq 15) BEFORE our op sent
    await applyPullPage('recv-test', {
      data_version: 1,
      last_seq: 15,
      next_seq: 15,
      has_more: false,
      server_time: '2026-12-24T09:00:00.000Z',
      changes: [
        {
          table: 'patients',
          seq: 15,
          row: makePatientRow(pId, 15, 'Other Desk Name') as unknown as Record<
            string,
            unknown
          >,
        },
      ],
    })

    // Waiting change MUST stay visible on top, while server version is kept in server_shadows
    expect((await db.patients.get(pId))?.full_name).toBe('Local Waiting Name')
    const shadow = await db.server_shadows.get(`patients:${pId}`)
    expect(shadow?.seq).toBe(15)
    expect((shadow?.row as { full_name?: string })?.full_name).toBe(
      'Other Desk Name',
    )
    expect((await db.pending_marks.get(`patients:${pId}`))?.status).toBe(
      'waiting',
    )

    // Now mark op as sent with seq 20
    await db.local_ops.update(op.op_id, { status: 'sent', seq: 20 })

    // Pull page up to seq 19 must STILL keep pending mark (not reached seq 20 yet)
    await applyPullPage('recv-test', {
      data_version: 1,
      last_seq: 20,
      next_seq: 19,
      has_more: true,
      server_time: '2026-12-24T09:01:00.000Z',
      changes: [],
    })
    expect(await db.pending_marks.get(`patients:${pId}`)).toBeDefined()

    // Pull reaches seq 20 -> clears pending mark and applies server row
    await applyPullPage('recv-test', {
      data_version: 1,
      last_seq: 20,
      next_seq: 20,
      has_more: false,
      server_time: '2026-12-24T09:02:00.000Z',
      changes: [
        {
          table: 'patients',
          seq: 20,
          row: makePatientRow(pId, 20, 'Converged Name') as unknown as Record<
            string,
            unknown
          >,
        },
      ],
    })
    expect(await db.pending_marks.get(`patients:${pId}`)).toBeUndefined()
    expect(await db.server_shadows.get(`patients:${pId}`)).toBeUndefined()
    expect((await db.patients.get(pId))?.full_name).toBe('Converged Name')
  })

  it('rolls back the whole incoming page when a later write batch fails', async () => {
    const db = getHospitalDb('recv-test')
    const sync = { last_seq: 0, data_version: 1, initial_download_done: true }
    await db.device_settings.put({ key: 'sync', value: sync })
    let attempted = 0
    const failLater = () => {
      attempted += 1
      if (attempted === 151) throw new Error('later batch failed')
    }
    db.patients.hook('creating', failLater)
    const changes = Array.from({ length: 301 }, (_, i) => ({
      table: 'patients' as const,
      seq: i + 1,
      row: makePatientRow(
        `incoming-${i}`,
        i + 1,
        `Patient ${i}`,
      ) as unknown as Record<string, unknown>,
    }))

    await expect(
      applyPullPage('recv-test', {
        data_version: 1,
        last_seq: 301,
        next_seq: 301,
        has_more: false,
        server_time: '2026-12-24T09:00:00.000Z',
        changes,
      }),
    ).rejects.toThrow('later batch failed')
    db.patients.hook('creating').unsubscribe(failLater)
    expect(attempted).toBe(151)
    expect(await db.patients.count()).toBe(0)
    expect((await db.device_settings.get('sync'))?.value).toEqual(sync)
  })

  it('tracks first download cursor across pages and resumes from saved position after interruption', async () => {
    const db = getHospitalDb('recv-test')
    let callNum = 0

    const pullTransport: PullChangesTransport = async ({ sinceSeq }) => {
      callNum += 1
      if (callNum === 1) {
        expect(sinceSeq).toBe(0)
        return {
          kind: 'ok',
          data: {
            data_version: 1,
            last_seq: 100,
            next_seq: 40,
            has_more: true,
            server_time: '2026-12-24T09:00:00.000Z',
            changes: [
              {
                table: 'patients',
                seq: 40,
                row: makePatientRow(
                  '55555555-5555-4555-8555-555555555551',
                  40,
                  'First Page',
                ) as unknown as Record<string, unknown>,
              },
            ],
          },
        }
      }
      if (callNum === 2) {
        return { kind: 'transient_error', reason: 'line_cut' }
      }
      expect(sinceSeq).toBe(40)
      return {
        kind: 'ok',
        data: {
          data_version: 1,
          last_seq: 100,
          next_seq: 100,
          has_more: false,
          server_time: '2026-12-24T09:01:00.000Z',
          changes: [
            {
              table: 'patients',
              seq: 100,
              row: makePatientRow(
                '55555555-5555-4555-8555-555555555552',
                100,
                'Second Page',
              ) as unknown as Record<string, unknown>,
            },
          ],
        },
      }
    }

    const engine = new SyncEngine('recv-test', {
      pullTransport,
      pushTransport: async () => ({ kind: 'ok', results: [] }),
    })

    // First attempt saves page 1 (seq 40) then line cuts on page 2
    await engine.pullUntilCaughtUp(CASHIER_1.staffId)
    expect(engine.getSnapshot().online).toBe(false)

    const syncMetaMid = (await db.device_settings.get('sync'))?.value as {
      last_seq: number
      initial_download_done: boolean
    }
    expect(syncMetaMid.last_seq).toBe(40)
    expect(syncMetaMid.initial_download_done).toBe(false)

    // Resume continues from 40 and completes at 100
    await engine.pullUntilCaughtUp(CASHIER_1.staffId)
    expect(engine.getSnapshot().online).toBe(true)
    const syncMetaDone = (await db.device_settings.get('sync'))?.value as {
      last_seq: number
      initial_download_done: boolean
    }
    expect(syncMetaDone.last_seq).toBe(100)
    expect(syncMetaDone.initial_download_done).toBe(true)
    expect(await db.patients.count()).toBe(2)
  })

  it('coalesces 100 broadcast signals in 1 second into at most 2 pulls and polls at most 12 times per idle hour', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    let pulls = 0
    const engine = new SyncEngine('recv-test', {
      pullTransport: async ({ sinceSeq }) => {
        pulls += 1
        return {
          kind: 'ok',
          data: {
            data_version: 1,
            last_seq: sinceSeq,
            next_seq: sinceSeq,
            has_more: false,
            server_time: '2026-12-24T09:00:00.000Z',
            changes: [],
          },
        }
      },
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      isPageVisible: () => true,
    })

    engine.setActiveStaffId(CASHIER_1.staffId)
    engine.setChannelConnected(true)

    for (let i = 0; i < 100; i++) {
      engine.handleRealtimeSignal(i + 1)
    }
    await vi.advanceTimersByTimeAsync(1100)
    await engine.waitForIdle()
    expect(pulls).toBeGreaterThanOrEqual(1)
    expect(pulls).toBeLessThanOrEqual(2)

    pulls = 0
    engine.startSafetyTimer()
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await engine.waitForIdle()
    expect(pulls).toBeLessThanOrEqual(12)

    // When channel is down, safety check switches to every 60 seconds
    pulls = 0
    engine.setChannelConnected(false)
    for (let m = 0; m < 3; m++) {
      await vi.advanceTimersByTimeAsync(60 * 1000)
      await engine.waitForIdle()
    }
    expect(pulls).toBe(3)

    engine.stop()
    await engine.waitForIdle()
    vi.useRealTimers()
  })

  it('Item 6: treats staff_inactive on pull or push as immediate deactivation, removes from lock screen, fires onStaffDeactivated, and preserves unsent ops', async () => {
    const db = getHospitalDb('recv-test')
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [500, 501], visit: [10] },
    })
    await db.local_staff_auth.put({
      staff_id: CASHIER_1.staffId,
      user_id: CASHIER_1.userId,
      username: CASHIER_1.username,
      full_name: CASHIER_1.fullName,
      roles: ['cashier'],
      pin_salt: 's',
      pin_hash: 'h',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T09:00:00.000Z',
      last_password_auth_at: '2026-12-24T09:00:00.000Z',
      session_expired: false,
      session_storage_key: 'k1',
    })
    const op = await enqueueAndApplyOp('recv-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: { full_name: 'Deactivated Mid-Work Op', sex: 'female' },
    })

    const deactivatedNotified: string[][] = []
    const engine = new SyncEngine('recv-test', {
      onStaffDeactivated: (ids) => {
        deactivatedNotified.push(ids)
      },
      pushTransport: async () => ({
        kind: 'auth_ended',
        reason: 'staff_inactive',
      }),
      pullTransport: async () => ({
        kind: 'auth_ended',
        reason: 'staff_inactive',
      }),
    })
    engine.setActiveStaffId(CASHIER_1.staffId)
    await engine.triggerSyncNow()

    expect(deactivatedNotified.flat()).toContain(CASHIER_1.staffId)
    expect(await db.local_staff_auth.get(CASHIER_1.staffId)).toBeUndefined()
    expect(await db.local_ops.get(op.op_id)).toBeDefined()
  })

  it('Item 7: falls back to another working login on this computer to receive, and flags needsLogin when none remain', async () => {
    const db = getHospitalDb('recv-test')
    const STAFF_2 = '30000000-0000-4000-8000-000000000002'
    await db.local_staff_auth.bulkPut([
      {
        staff_id: CASHIER_1.staffId,
        user_id: CASHIER_1.userId,
        username: CASHIER_1.username,
        full_name: CASHIER_1.fullName,
        roles: ['cashier'],
        pin_salt: 's',
        pin_hash: 'h',
        failed_pin_attempts: 0,
        pin_lockout_until: null,
        last_unlocked_at: '2026-12-24T10:00:00.000Z',
        last_password_auth_at: '2026-12-24T10:00:00.000Z',
        session_expired: false,
        session_storage_key: 'k1',
      },
      {
        staff_id: STAFF_2,
        user_id: '31000000-0000-4000-8000-000000000002',
        username: 'cashier2',
        full_name: 'Daniel Fon',
        roles: ['cashier'],
        pin_salt: 's',
        pin_hash: 'h',
        failed_pin_attempts: 0,
        pin_lockout_until: null,
        last_unlocked_at: '2026-12-24T09:00:00.000Z',
        last_password_auth_at: '2026-12-24T09:00:00.000Z',
        session_expired: false,
        session_storage_key: 'k2',
      },
    ])

    const triedStaffIds: string[] = []
    let failAllAuth = false
    const engine = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: async ({ staffId, sinceSeq }) => {
        triedStaffIds.push(staffId)
        if (staffId === CASHIER_1.staffId || failAllAuth) {
          await db.local_staff_auth.update(staffId, { session_expired: true })
          return { kind: 'auth_ended', reason: 'invalid_jwt' }
        }
        return {
          kind: 'ok',
          data: {
            data_version: 1,
            last_seq: sinceSeq,
            next_seq: sinceSeq,
            has_more: false,
            server_time: '2026-12-24T10:00:00.000Z',
            changes: [],
          },
        }
      },
    })
    engine.setActiveStaffId(CASHIER_1.staffId)
    await engine.triggerSyncNow()

    expect(triedStaffIds).toEqual([CASHIER_1.staffId, STAFF_2])
    expect(engine.getSnapshot().online).toBe(true)
    expect((engine.getSnapshot() as { needsLogin?: boolean }).needsLogin).toBe(
      false,
    )

    // When all logins on this computer have ended, needsLogin is true and online is false
    failAllAuth = true
    await engine.triggerSyncNow()
    expect(engine.getSnapshot().online).toBe(false)
    expect((engine.getSnapshot() as { needsLogin?: boolean }).needsLogin).toBe(
      true,
    )
  })

  it('Item 9: stopping SyncEngine halts multi-page pull loops cleanly and guarantees at most one pull runs at a time', async () => {
    const db = getHospitalDb('recv-test')
    await db.local_staff_auth.put({
      staff_id: CASHIER_1.staffId,
      user_id: CASHIER_1.userId,
      username: CASHIER_1.username,
      full_name: CASHIER_1.fullName,
      roles: ['cashier'],
      pin_salt: 's',
      pin_hash: 'h',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T10:00:00.000Z',
      last_password_auth_at: '2026-12-24T10:00:00.000Z',
      session_expired: false,
      session_storage_key: 'k1',
    })

    let markPage1Started!: () => void
    const page1Started = new Promise<void>((r) => {
      markPage1Started = r
    })
    let releasePage1!: () => void
    const page1Gate = new Promise<void>((r) => {
      releasePage1 = r
    })
    const sinceSeqs: number[] = []
    let concurrent = 0
    let maxConcurrent = 0

    const engine = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: async ({ sinceSeq }) => {
        concurrent += 1
        if (concurrent > maxConcurrent) maxConcurrent = concurrent
        sinceSeqs.push(sinceSeq)
        try {
          if (sinceSeq === 0) {
            markPage1Started()
            await page1Gate
            return {
              kind: 'ok',
              data: {
                data_version: 1,
                last_seq: 100,
                next_seq: 40,
                has_more: true,
                server_time: '2026-12-24T10:00:00.000Z',
                changes: [],
              },
            }
          }
          return {
            kind: 'ok',
            data: {
              data_version: 1,
              last_seq: 100,
              next_seq: 100,
              has_more: false,
              server_time: '2026-12-24T10:00:00.000Z',
              changes: [],
            },
          }
        } finally {
          concurrent -= 1
        }
      },
    })

    engine.setActiveStaffId(CASHIER_1.staffId)
    const runPromise = engine.triggerSyncNow()
    await page1Started

    // Stop engine while page 1 is still in flight -> must NOT request page 2!
    engine.stop()
    releasePage1()
    await runPromise

    expect(maxConcurrent).toBe(1)
    expect(sinceSeqs).toEqual([0])
  })

  it('Item 16: SyncEngine does not reserve numbers before computer setup completes', async () => {
    const db = getHospitalDb('recv-test')
    await db.local_staff_auth.put({
      staff_id: CASHIER_1.staffId,
      user_id: CASHIER_1.userId,
      username: CASHIER_1.username,
      full_name: CASHIER_1.fullName,
      roles: ['cashier'],
      pin_salt: 's',
      pin_hash: 'h',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T10:00:00.000Z',
      last_password_auth_at: '2026-12-24T10:00:00.000Z',
      session_expired: false,
      session_storage_key: 'k1',
    })
    window.localStorage.setItem(
      `mpg-carehub:auth:recv-test:${CASHIER_1.staffId}`,
      JSON.stringify({
        access_token: 'tok',
        refresh_token: 'ref',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer',
        user: { id: CASHIER_1.userId },
      }),
    )

    const reserveCalls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('reserve_numbers')) {
          reserveCalls.push(url)
        }
        return new Response(JSON.stringify({ start: 1, end: 200 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const engine = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: async ({ sinceSeq }) => ({
        kind: 'ok',
        data: {
          data_version: 1,
          last_seq: sinceSeq,
          next_seq: sinceSeq,
          has_more: false,
          server_time: '2026-12-24T10:00:00.000Z',
          changes: [],
        },
      }),
    })

    await db.device_settings.delete('computer')
    engine.setActiveStaffId(CASHIER_1.staffId)
    await engine.triggerSyncNow()

    expect(reserveCalls).toHaveLength(0)
  })

  it('PR3-followup 1a: non-leader SyncEngine never runs pull/push itself and asks leader via BroadcastChannel', async () => {
    const channelsByName = new Map<string, Set<MockChannel>>()
    class MockChannel {
      readonly name: string
      private listeners = new Set<(ev: { data: unknown }) => void>()
      constructor(name: string) {
        this.name = name
        let set = channelsByName.get(name)
        if (!set) {
          set = new Set()
          channelsByName.set(name, set)
        }
        set.add(this)
      }
      postMessage(data: unknown) {
        const peers = channelsByName.get(this.name) ?? new Set()
        for (const peer of peers) {
          if (peer === this) continue
          for (const fn of peer.listeners) {
            fn({ data })
          }
        }
      }
      addEventListener(_type: string, fn: (ev: { data: unknown }) => void) {
        this.listeners.add(fn)
      }
      removeEventListener(_type: string, fn: (ev: { data: unknown }) => void) {
        this.listeners.delete(fn)
      }
      close() {
        channelsByName.get(this.name)?.delete(this)
        this.listeners.clear()
      }
    }
    vi.stubGlobal('BroadcastChannel', MockChannel)
    await deleteHospitalDb('recv-test')
    const db = getHospitalDb('recv-test')
    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        device_kind: 'computer',
      },
    })
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: {
        patient: Array.from({ length: 150 }, (_, i) => i + 1),
        visit: Array.from({ length: 150 }, (_, i) => i + 1),
      },
    })
    await db.local_staff_auth.put({
      staff_id: CASHIER_1.staffId,
      user_id: CASHIER_1.userId,
      username: CASHIER_1.username,
      full_name: CASHIER_1.fullName,
      roles: ['cashier'],
      pin_salt: 's',
      pin_hash: 'h',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T10:00:00.000Z',
      last_password_auth_at: '2026-12-24T10:00:00.000Z',
      session_expired: false,
      session_storage_key: 'k1',
    })

    // Fake Web Locks + BroadcastChannel so Engine A holds the exclusive lock and Engine B waits
    let lockHeld = false
    const waiters: Array<() => void> = []
    vi.stubGlobal('navigator', {
      locks: {
        request: async (
          _name: string,
          options: { signal?: AbortSignal },
          cb: () => Promise<void>,
        ) => {
          if (lockHeld) {
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                reject(
                  Object.assign(new Error('Aborted'), { name: 'AbortError' }),
                )
              }
              if (options?.signal?.aborted) {
                onAbort()
                return
              }
              options?.signal?.addEventListener('abort', onAbort, {
                once: true,
              })
              waiters.push(() => {
                options?.signal?.removeEventListener('abort', onAbort)
                resolve()
              })
            })
          }
          lockHeld = true
          try {
            await cb()
          } finally {
            lockHeld = false
            const next = waiters.shift()
            next?.()
          }
        },
      },
    })

    const pullA = vi.fn(async ({ sinceSeq }: { sinceSeq: number }) => ({
      kind: 'ok' as const,
      data: {
        data_version: 1,
        last_seq: sinceSeq,
        next_seq: sinceSeq,
        has_more: false,
        server_time: '2026-12-24T10:00:00.000Z',
        changes: [],
      },
    }))
    const pullB = vi.fn(async ({ sinceSeq }: { sinceSeq: number }) => ({
      kind: 'ok' as const,
      data: {
        data_version: 1,
        last_seq: sinceSeq,
        next_seq: sinceSeq,
        has_more: false,
        server_time: '2026-12-24T10:00:00.000Z',
        changes: [],
      },
    }))

    const engineA = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: pullA,
    })
    const engineB = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: pullB,
    })
    engineA.setActiveStaffId(CASHIER_1.staffId)
    engineB.setActiveStaffId(CASHIER_1.staffId)

    engineA.start()
    await new Promise((r) => setTimeout(r, 20))
    engineB.start()
    await new Promise((r) => setTimeout(r, 20))

    expect(engineA.getSnapshot().isLeader).toBe(true)
    expect(engineB.getSnapshot().isLeader).toBe(false)

    await vi.waitFor(() => {
      expect(pullA.mock.calls.length).toBeGreaterThanOrEqual(1)
    })
    await engineA.waitForIdle()
    const callsBefore = pullA.mock.calls.length
    await engineB.triggerSyncNow()
    await vi.waitFor(() => {
      expect(pullA.mock.calls.length).toBeGreaterThan(callsBefore)
    })
    await engineA.waitForIdle()

    // Non-leader Engine B must NEVER call pullB itself; Engine A handles the forwarded request
    expect(pullB).not.toHaveBeenCalled()

    // Stage 3 Step 1.3: second window asks leader for its present state when it opens
    // instead of waiting up to a minute showing Offline.
    const engineC = new SyncEngine('recv-test', {
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: pullB,
    })
    engineC.setActiveStaffId(CASHIER_1.staffId)
    engineC.start()
    await new Promise((r) => setTimeout(r, 30))
    expect(engineC.getSnapshot().isLeader).toBe(false)
    expect(engineC.getSnapshot().online).toBe(true)

    // Stage 3 Step 1.2: leader starts syncing automatically when it sees a new waiting change in local data
    const pushCountBefore = pullA.mock.calls.length
    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        clinic_id: CLINIC_ID,
        sound_enabled: true,
      },
    })
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [501, 502], visit: [] },
    })
    await enqueueAndApplyOp('recv-test', {
      type: 'patient.create',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: CASHIER_1,
      payload: { full_name: 'Closed Window Patient', sex: 'female' },
    })
    // Deliver cross-tab db-changed event as if a second window saved and closed immediately
    const win2DbCh = new BroadcastChannel('mpg-carehub:db:recv-test')
    win2DbCh.postMessage({ type: 'db-changed', at: Date.now() })
    win2DbCh.close()
    await new Promise((r) => setTimeout(r, 350))
    await engineA.waitForIdle()
    expect(pullA.mock.calls.length).toBeGreaterThan(pushCountBefore)

    engineA.stop()
    engineB.stop()
    engineC.stop()
  })
})
