import { afterEach, describe, expect, it, vi } from 'vitest'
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
  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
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
})
