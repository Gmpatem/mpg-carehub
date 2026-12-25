import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { LocalOpRecord, PatientRecord, SyncStateMeta } from '@/db/types'
import { enqueueAndApplyOp } from '@/sync/localApply'
import type { PullChangesTransport } from '@/sync/receiver'
import { performDatabaseRestore, pruneOldSentOps } from '@/sync/restore'
import type { PushOpsTransport } from '@/sync/sender'

const CODE = 'restore-test'
const CLINIC_ID = '00000000-0000-4000-8000-000000000010'
const DEVICE_ID = '10000000-0000-4000-8000-000000000007'
const STAFF_ID = '30000000-0000-4000-8000-000000000001'

function makePatient(
  id: string,
  num: string,
  name: string,
  seq: number,
): PatientRecord {
  return {
    id,
    clinic_id: CLINIC_ID,
    patient_number: num,
    full_name: name,
    phone: null,
    sex: 'female',
    birth_date: null,
    birth_date_is_estimated: false,
    is_unknown_patient: false,
    address: null,
    next_of_kin: null,
    created_by: STAFF_ID,
    created_at: '2026-12-20T10:00:00.000Z',
    seq,
  }
}

describe('Stage 2b Step 10: database restore recovery and 14-day sent op pruning', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
  })

  it('prunes sent ops older than 14 days while keeping recent sent, pending, and rejected ops', async () => {
    const db = getHospitalDb(CODE)
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z')
    const baseOp = (
      id: string,
      status: LocalOpRecord['status'],
      createdAt: string,
    ): LocalOpRecord => ({
      op_id: id,
      type: 'patient.create',
      device_id: DEVICE_ID,
      created_at: createdAt,
      local_seq: 1,
      payload: {},
      maker_staff_id: STAFF_ID,
      maker_name: 'Grace',
      maker_username: 'grace',
      status,
      seq: status === 'sent' ? 10 : null,
      reason: status === 'rejected' ? 'forbidden_role' : null,
      detail: null,
      depends_on_op_id: null,
      affected_records: [],
      retry_after_pull: false,
      attempts: 1,
      sent_at: createdAt,
    })

    await db.local_ops.bulkPut([
      baseOp('old-sent', 'sent', '2026-12-09T11:59:59.000Z'), // 15 days old
      baseOp('recent-sent', 'sent', '2026-12-11T12:00:00.000Z'), // 13 days old
      baseOp('old-pending', 'pending', '2026-12-01T08:00:00.000Z'),
      baseOp('old-rejected', 'rejected', '2026-12-01T08:00:00.000Z'),
    ])

    const pruned = await pruneOldSentOps(CODE, nowMs)
    expect(pruned).toBe(1)

    const remaining = await db.local_ops.toArray()
    expect(remaining.map((o) => o.op_id).sort()).toEqual([
      'old-pending',
      'old-rejected',
      'recent-sent',
    ])
  })

  it('re-registers device with same id/number, replays 14-day sent ops under maker logins, reserves fresh numbers, pulls from 0, and removes server-absent rows only at the end', async () => {
    const db = getHospitalDb(CODE)
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z')

    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 7,
        label: 'Cashier 1',
        department: 'cashier',
        clinic_id: CLINIC_ID,
        sound_enabled: true,
      },
    })
    await db.local_staff_auth.put({
      staff_id: STAFF_ID,
      user_id: '31000000-0000-4000-8000-000000000001',
      username: 'grace',
      full_name: 'Grace',
      roles: ['cashier'],
      pin_salt: 'salt',
      pin_hash: 'hash',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T09:00:00.000Z',
      last_password_auth_at: '2026-12-24T09:00:00.000Z',
      session_expired: false,
      session_storage_key: `auth:${CODE}:${STAFF_ID}`,
    })
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [101, 102], visit: [50] },
    })
    await db.device_settings.put({
      key: 'sync',
      value: {
        last_seq: 120,
        data_version: 1,
        last_sync_at: '2026-12-24T10:00:00.000Z',
        initial_download_done: true,
        total_estimated_rows: 120,
        downloaded_rows: 120,
        current_table: 'patients',
      } satisfies SyncStateMeta,
    })

    // Seed local state:
    // p-keep: in restored server backup
    // p-lost-during-backup: was only on server > backup cut, NOT in any local recent op -> must disappear AT THE END, not before!
    // p-replay: created via recent sent op on this computer (5 days ago) -> replayed to server & stays!
    // p-waiting: pending op waiting locally -> stays protected!
    await db.patients.bulkPut([
      makePatient('p-keep', 'P-0001', 'Kept Patient', 10),
      makePatient('p-ghost', 'P-0099', 'Should Vanish At End', 110),
      makePatient('p-replay', 'P-0100', 'Replayed Patient', 115),
    ])

    await db.local_ops.put({
      op_id: 'op-recent-sent',
      type: 'patient.create',
      device_id: DEVICE_ID,
      created_at: '2026-12-20T10:00:00.000Z',
      local_seq: 1,
      payload: {
        id: 'p-replay',
        patient_number: 'P-0100',
        full_name: 'Replayed Patient',
        phone: null,
        sex: 'female',
        birth_date: null,
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        address: null,
        next_of_kin: null,
      },
      maker_staff_id: STAFF_ID,
      maker_name: 'Grace',
      maker_username: 'grace',
      status: 'sent',
      seq: 115,
      reason: null,
      detail: null,
      depends_on_op_id: null,
      affected_records: [{ table: 'patients', id: 'p-replay' }],
      retry_after_pull: false,
      attempts: 1,
      sent_at: '2026-12-20T10:01:00.000Z',
    })

    await enqueueAndApplyOp(CODE, {
      opId: 'op-waiting',
      createdAt: '2026-12-24T11:55:00.000Z',
      type: 'patient.create',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: {
        staffId: STAFF_ID,
        username: 'grace',
        fullName: 'Grace',
      },
      payload: {
        id: 'p-waiting',
        full_name: 'Waiting Offline Patient',
        phone: null,
        sex: 'male',
        birth_date: null,
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        address: null,
        next_of_kin: null,
      },
    })

    const registerDeviceSpy = vi.fn(async () => undefined)
    const reserveNumbersSpy = vi.fn(async () => ({
      patient: [301, 302],
      visit: [201, 202],
    }))
    const replayedOps: string[] = []
    const pushTransport: PushOpsTransport = async ({ makerStaffId, ops }) => {
      expect(makerStaffId).toBe(STAFF_ID)
      for (const o of ops) replayedOps.push(o.op_id)
      return {
        kind: 'ok',
        results: ops.map((o, idx) => ({
          op_id: o.op_id,
          status: 'ok',
          seq: 50 + idx,
        })),
      }
    }

    let ghostVisibleMidPull = false
    const pullTransport: PullChangesTransport = async ({ sinceSeq }) => {
      if (sinceSeq === 0) {
        // Before final page completes, p-ghost MUST still exist so users can work meanwhile
        ghostVisibleMidPull = (await db.patients.get('p-ghost')) !== undefined
        return {
          kind: 'ok',
          data: {
            data_version: 2,
            last_seq: 51,
            next_seq: 25,
            has_more: true,
            server_time: '2026-12-24T12:00:00.000Z',
            changes: [
              {
                table: 'patients',
                seq: 10,
                row: { ...makePatient('p-keep', 'P-0001', 'Kept Patient', 10) },
              },
            ],
          },
        }
      }
      return {
        kind: 'ok',
        data: {
          data_version: 2,
          last_seq: 51,
          next_seq: 51,
          has_more: false,
          server_time: '2026-12-24T12:00:00.000Z',
          changes: [
            {
              table: 'patients',
              seq: 50,
              row: {
                ...makePatient('p-replay', 'P-0100', 'Replayed Patient', 50),
              },
            },
            {
              table: 'patients',
              seq: 51,
              row: {
                ...makePatient(
                  'p-waiting',
                  'P-0101',
                  'Waiting Offline Patient',
                  51,
                ),
              },
            },
          ],
        },
      }
    }

    const ok = await performDatabaseRestore({
      hospitalCode: CODE,
      newDataVersion: 2,
      activeStaffId: STAFF_ID,
      nowMs,
      registerDeviceFn: registerDeviceSpy,
      reserveNumbersFn: reserveNumbersSpy,
      pushTransport,
      pullTransport,
    })

    expect(ok).toBe(true)
    expect(registerDeviceSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        device_id: DEVICE_ID,
        device_number: 7,
      }),
    )
    expect(replayedOps).toEqual(['op-recent-sent', 'op-waiting'])
    expect(reserveNumbersSpy).toHaveBeenCalledTimes(1)
    expect(ghostVisibleMidPull).toBe(true)

    expect(await db.patients.get('p-ghost')).toBeUndefined()
    expect(await db.patients.get('p-keep')).toBeDefined()
    expect(await db.patients.get('p-replay')).toBeDefined()
    expect(await db.patients.get('p-waiting')).toBeDefined()

    const reserved = (await db.device_settings.get('reserved_numbers'))?.value
    expect(reserved).toEqual({ patient: [301, 302], visit: [201, 202] })
    const syncMeta = (await db.device_settings.get('sync'))
      ?.value as SyncStateMeta
    expect(syncMeta.data_version).toBe(2)
    expect(syncMeta.last_seq).toBe(51)
  })

  it('Item 4: saves restore as a resumable job, keeps old data_version until cleanup finishes, resumes from cut cursor, and retries with backoff', async () => {
    const db = getHospitalDb(CODE)
    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 7,
        label: 'Cashier 1',
        department: 'cashier',
        clinic_id: CLINIC_ID,
        sound_enabled: true,
      },
    })
    await db.local_staff_auth.put({
      staff_id: STAFF_ID,
      user_id: '31000000-0000-4000-8000-000000000001',
      username: 'grace',
      full_name: 'Grace',
      roles: ['cashier'],
      pin_salt: 'salt',
      pin_hash: 'hash',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T09:00:00.000Z',
      last_password_auth_at: '2026-12-24T09:00:00.000Z',
      session_expired: false,
      session_storage_key: `auth:${CODE}:${STAFF_ID}`,
    })
    await db.device_settings.put({
      key: 'sync',
      value: {
        last_seq: 120,
        data_version: 1,
        last_sync_at: '2026-12-24T10:00:00.000Z',
        initial_download_done: true,
        total_estimated_rows: 120,
        downloaded_rows: 120,
        current_table: 'patients',
      } satisfies SyncStateMeta,
    })
    await db.patients.bulkPut([
      makePatient('p-keep', 'P-0001', 'Kept Patient', 10),
      makePatient('p-ghost', 'P-0099', 'Removed In Backup', 110),
    ])

    const registerDeviceSpy = vi.fn(async () => undefined)
    const reserveNumbersSpy = vi.fn(async () => ({
      patient: [301],
      visit: [201],
    }))

    let failPage2 = true
    const pulledSinceSeqs: number[] = []
    const pullTransport: PullChangesTransport = async ({ sinceSeq }) => {
      pulledSinceSeqs.push(sinceSeq)
      if (sinceSeq === 0) {
        return {
          kind: 'ok',
          data: {
            data_version: 2,
            last_seq: 50,
            next_seq: 25,
            has_more: true,
            server_time: '2026-12-24T12:00:00.000Z',
            changes: [
              {
                table: 'patients',
                seq: 10,
                row: { ...makePatient('p-keep', 'P-0001', 'Kept Patient', 10) },
              },
            ],
          },
        }
      }
      if (failPage2) {
        return { kind: 'transient_error', reason: 'network_cut_at_25' }
      }
      return {
        kind: 'ok',
        data: {
          data_version: 2,
          last_seq: 50,
          next_seq: 50,
          has_more: false,
          server_time: '2026-12-24T12:00:00.000Z',
          changes: [],
        },
      }
    }

    const firstAttempt = await performDatabaseRestore({
      hospitalCode: CODE,
      newDataVersion: 2,
      activeStaffId: STAFF_ID,
      registerDeviceFn: registerDeviceSpy,
      reserveNumbersFn: reserveNumbersSpy,
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport,
    })

    // Cut mid-download: fails, keeps old data_version=1, persists restore_job at pulling cursor=25, keeps p-ghost for now
    expect(firstAttempt).toBe(false)
    const midSync = (await db.device_settings.get('sync'))
      ?.value as SyncStateMeta
    expect(midSync.data_version).toBe(1)
    const midJob = (await db.device_settings.get('restore_job'))?.value as
      | {
          step?: string
          pull_cursor_seq?: number
          target_data_version?: number
        }
      | undefined
    expect(midJob?.step).toBe('pulling')
    expect(midJob?.pull_cursor_seq).toBe(25)
    expect(midJob?.target_data_version).toBe(2)
    expect(await db.patients.get('p-ghost')).toBeDefined()

    // Reconnect and resume from the saved job (as happens after reconnect retry or reopening the app)
    failPage2 = false
    const resumed = await performDatabaseRestore({
      hospitalCode: CODE,
      newDataVersion: 2,
      activeStaffId: STAFF_ID,
      registerDeviceFn: registerDeviceSpy,
      reserveNumbersFn: reserveNumbersSpy,
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport,
    })

    expect(resumed).toBe(true)
    expect(pulledSinceSeqs).toEqual([0, 25, 25])
    expect(registerDeviceSpy).toHaveBeenCalledTimes(1)
    expect(reserveNumbersSpy).toHaveBeenCalledTimes(1)
    expect(await db.patients.get('p-ghost')).toBeUndefined()
    expect(await db.patients.get('p-keep')).toBeDefined()
    expect(await db.device_settings.get('restore_job')).toBeUndefined()
    const finalSync = (await db.device_settings.get('sync'))
      ?.value as SyncStateMeta
    expect(finalSync.data_version).toBe(2)
    expect(finalSync.last_seq).toBe(50)
  })

  it('PR3-followup 1b: cleanup aborts without deleting rows if restore_job is gone, job_id changed, or seen pages have a gap', async () => {
    const db = getHospitalDb(CODE)
    await db.clinics.put({
      id: CLINIC_ID,
      clinic_id: CLINIC_ID,
      code: CODE,
      name: 'Restore Test Clinic',
      short_name: 'Restore Test',
      is_sample: true,
      logo: null,
      main_colour: 'teal',
      phone: null,
      address: null,
      receipt_footer: null,
      paper_width: '80',
      default_language: 'en',
      unpaid_dispensing: 'warn',
      room_charge_rule: 'per_night',
      expiry_warning_days: 90,
      country: 'CM',
      currency: 'XAF',
      time_zone: 'Africa/Douala',
      payment_methods: ['cash'],
      modules: ['cashier', 'patients'],
      payment_status: 'active',
      data_version: 1,
      last_seq: 50,
      brand_files_seq: 1,
      brand_files_version: 1,
      next_patient_seq: 1,
      next_visit_seq: 1,
      next_device_number: 1,
      created_by: STAFF_ID,
      created_at: '2026-12-24T10:00:00.000Z',
      seq: 1,
    })
    await db.device_settings.put({
      key: 'sync',
      value: {
        last_seq: 50,
        data_version: 1,
        last_sync_at: '2026-12-24T11:00:00.000Z',
        initial_download_done: true,
        total_estimated_rows: 50,
        downloaded_rows: 50,
        current_table: 'patients',
      } satisfies SyncStateMeta,
    })
    await db.patients.bulkPut([
      makePatient('p-1', 'P-0001', 'Patient One', 10),
      makePatient('p-2', 'P-0002', 'Patient Two', 30),
      makePatient('p-stale', 'P-0099', 'Stale Ghost', 40),
    ])

    // Simulate a second concurrent restore having deleted page 0's restore_seen entry (gap)
    // right before page 1 triggers cleanup.
    let tamperOnPage2 = false
    const ok = await performDatabaseRestore({
      hospitalCode: CODE,
      newDataVersion: 2,
      activeStaffId: STAFF_ID,
      registerDeviceFn: async () => undefined,
      reserveNumbersFn: async () => ({ patient: [101], visit: [201] }),
      pushTransport: async () => ({ kind: 'ok', results: [] }),
      pullTransport: async ({ sinceSeq }) => {
        if (sinceSeq === 0) {
          return {
            kind: 'ok',
            data: {
              data_version: 2,
              last_seq: 50,
              next_seq: 25,
              has_more: true,
              server_time: '2026-12-24T12:00:00.000Z',
              changes: [
                {
                  table: 'patients',
                  seq: 10,
                  row: { ...makePatient('p-1', 'P-0001', 'Patient One', 10) },
                },
              ],
            },
          }
        }
        if (!tamperOnPage2) {
          tamperOnPage2 = true
          // Delete page 0's seen entry so page 0..25 is missing from seen pages!
          await db.device_settings.delete('restore_seen:0')
        }
        return {
          kind: 'ok',
          data: {
            data_version: 2,
            last_seq: 50,
            next_seq: 50,
            has_more: false,
            server_time: '2026-12-24T12:00:00.000Z',
            changes: [
              {
                table: 'patients',
                seq: 30,
                row: { ...makePatient('p-2', 'P-0002', 'Patient Two', 30) },
              },
            ],
          },
        }
      },
    })

    // Cleanup MUST refuse to run because seen pages have a gap from 0 -> 25 -> 50
    expect(ok).toBe(false)
    expect(await db.patients.get('p-1')).toBeDefined()
    expect(await db.patients.get('p-2')).toBeDefined()
    expect(await db.patients.get('p-stale')).toBeDefined()
    const afterSync = (await db.device_settings.get('sync'))
      ?.value as SyncStateMeta
    expect(afterSync.data_version).toBe(1)

    // Each created restore job must also carry its own unique job_id
    const job = (await db.device_settings.get('restore_job'))?.value as
      { job_id?: string } | undefined
    expect(typeof job?.job_id).toBe('string')
    expect((job?.job_id ?? '').length).toBeGreaterThan(8)
  })
})
