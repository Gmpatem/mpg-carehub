import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { OP_REASONS } from '@/sync/ops/reasons'
import { describeOpReason, hasTechnicalJargon } from '@/sync/opReasonMessages'
import {
  PUSH_RETRY_DELAYS_MS,
  PUSH_TIMEOUT_MS,
  RetryBackoffScheduler,
  flushPendingOps,
  retryRejectedOpChain,
  setAsideRejectedOpChain,
  type PushOpsTransport,
} from '@/sync/sender'

const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const DEVICE_ID = '20000000-0000-4000-8000-000000000001'
const CASHIER_1 = {
  staffId: '30000000-0000-4000-8000-000000000001',
  userId: '31000000-0000-4000-8000-000000000001',
  username: 'cashier1',
  fullName: 'Mercy Abanda',
}
const CASHIER_2 = {
  staffId: '30000000-0000-4000-8000-000000000002',
  userId: '31000000-0000-4000-8000-000000000002',
  username: 'cashier2',
  fullName: 'Daniel Ashu',
}
const ADMIN_1 = {
  staffId: '30000000-0000-4000-8000-000000000003',
  userId: '31000000-0000-4000-8000-000000000003',
  username: 'admin',
  fullName: 'Helen Mbua',
}

async function seedTestDb(code: string) {
  const db = getHospitalDb(code)
  await db.device_settings.put({
    key: 'reserved_numbers',
    value: { patient: [142, 143, 144, 145], visit: [10, 11] },
  })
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
  for (const person of [CASHIER_1, CASHIER_2, ADMIN_1]) {
    await db.local_staff_auth.put({
      staff_id: person.staffId,
      user_id: person.userId,
      username: person.username,
      full_name: person.fullName,
      roles: person.username === 'admin' ? ['admin'] : ['cashier'],
      pin_salt: 'salt',
      pin_hash: 'hash',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T09:00:00.000Z',
      last_password_auth_at: '2026-12-24T09:00:00.000Z',
      session_expired: false,
      session_storage_key: `auth:${code}:${person.staffId}`,
    })
  }
  return db
}

describe('Stage 2b Step 4: Sending engine', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await deleteHospitalDb('send-test')
  })

  it('translates every reason code in EN and FR without technical words', () => {
    expect(PUSH_RETRY_DELAYS_MS).toEqual([2000, 5000, 15000, 60000])
    expect(PUSH_TIMEOUT_MS).toBe(20000)

    for (const reason of OP_REASONS) {
      const en = describeOpReason(reason, 'en', { adminName: 'Helen Mbua' })
      const fr = describeOpReason(reason, 'fr', { adminName: 'Helen Mbua' })
      expect(en.length).toBeGreaterThan(10)
      expect(fr.length).toBeGreaterThan(10)
      expect(en).not.toContain(reason)
      expect(fr).not.toContain(reason)
      expect(hasTechnicalJargon(en)).toBe(false)
      expect(hasTechnicalJargon(fr)).toBe(false)
    }
  })

  it('applies patient.create + reserved patient number + op + pending mark in one transaction', async () => {
    const db = await seedTestDb('send-test')

    const op = await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        full_name: 'Florence Mokube Enanga',
        sex: 'female',
        phone: '+237 670000010',
      },
    })

    const savedPatient = await db.patients.get(String(op.payload.id))
    expect(savedPatient?.patient_number).toBe('P-0142')
    expect(savedPatient?.full_name).toBe('Florence Mokube Enanga')

    const reserved = (await db.device_settings.get('reserved_numbers'))
      ?.value as {
      patient: number[]
    }
    expect(reserved.patient).toEqual([143, 144, 145])

    const storedOp = await db.local_ops.get(op.op_id)
    expect(storedOp?.status).toBe('pending')

    const mark = await db.pending_marks.get(`patients:${op.payload.id}`)
    expect(mark?.status).toBe('waiting')
    expect(mark?.op_id).toBe(op.op_id)

    const shadow = await db.server_shadows.get(`patients:${op.payload.id}`)
    expect(shadow?.row).toBeNull()
  })

  it('sends each maker under their own login, skips expired sessions so others keep sending, and handles ok / rejected / later + dependency holds', async () => {
    const db = await seedTestDb('send-test')

    const op1 = await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        full_name: 'Patient One',
        sex: 'female',
      },
    })
    const op2DepOn1 = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        id: op1.payload.id,
        address: 'Limbe',
      },
    })
    expect(op2DepOn1.depends_on_op_id).toBe(op1.op_id)

    const op3Cashier2 = await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_2,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        full_name: 'Patient Two',
        sex: 'male',
      },
    })

    // Simulate cashier1 expired session -> cashier1's ops wait, cashier2's op STILL sends
    await db.local_staff_auth.update(CASHIER_1.staffId, {
      session_expired: true,
    })

    const calls: Array<{
      makerStaffId: string
      opIds: string[]
      sentAt: string
    }> = []
    const transport: PushOpsTransport = async ({
      makerStaffId,
      ops,
      sentAt,
    }) => {
      calls.push({
        makerStaffId,
        opIds: ops.map((o) => o.op_id),
        sentAt,
      })
      return {
        kind: 'ok',
        results: ops.map((o) => ({ op_id: o.op_id, status: 'ok', seq: 55 })),
      }
    }

    await flushPendingOps('send-test', transport)
    expect(calls).toHaveLength(1)
    expect(calls[0].makerStaffId).toBe(CASHIER_2.staffId)
    expect(calls[0].opIds).toEqual([op3Cashier2.op_id])
    expect(calls[0].sentAt).toBeTruthy()
    expect((await db.local_ops.get(op3Cashier2.op_id))?.seq).toBe(55)
    expect((await db.local_ops.get(op1.op_id))?.status).toBe('pending')

    // Restore cashier1 session -> server answers 'later' for op1 -> op2DepOn1 waits too
    await db.local_staff_auth.update(CASHIER_1.staffId, {
      session_expired: false,
    })
    const laterTransport: PushOpsTransport = async ({ makerStaffId, ops }) => {
      expect(makerStaffId).toBe(CASHIER_1.staffId)
      return {
        kind: 'ok',
        results: ops.map((o) =>
          o.op_id === op1.op_id
            ? { op_id: o.op_id, status: 'later', reason: 'unknown_device' }
            : { op_id: o.op_id, status: 'later', reason: 'patient_not_found' },
        ),
      }
    }
    await flushPendingOps('send-test', laterTransport)
    expect((await db.local_ops.get(op1.op_id))?.retry_after_pull).toBe(true)

    // Next flush BEFORE pull does NOT resend op1 or its dependent op2DepOn1
    const secondCalls: string[] = []
    await flushPendingOps('send-test', async ({ ops }) => {
      secondCalls.push(...ops.map((o) => o.op_id))
      return { kind: 'ok', results: [] }
    })
    expect(secondCalls).toEqual([])
  })

  it('chains Try again and Set aside across dependent ops and restores server shadow on Set aside', async () => {
    const db = await seedTestDb('send-test')
    // Put existing server patient row first
    const existingPatientId = '55555555-5555-4555-8555-555555555555'
    await db.patients.put({
      id: existingPatientId,
      clinic_id: CLINIC_ID,
      patient_number: 'P-0100',
      full_name: 'Original Name',
      phone: null,
      sex: 'female',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: 'Buea',
      next_of_kin: null,
      created_by: CASHIER_1.staffId,
      created_at: '2026-12-24T07:00:00.000Z',
      seq: 10,
    })

    const opA = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: ADMIN_1, // will be rejected for forbidden_role
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        id: existingPatientId,
        full_name: 'Edited Name 1',
      },
    })
    const opB = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        id: existingPatientId,
        address: 'Douala New',
      },
    })
    expect(opB.depends_on_op_id).toBe(opA.op_id)

    // Reject opA
    await flushPendingOps('send-test', async ({ makerStaffId, ops }) => {
      if (makerStaffId === ADMIN_1.staffId) {
        return {
          kind: 'ok',
          results: ops.map((o) => ({
            op_id: o.op_id,
            status: 'rejected',
            reason: 'forbidden_role',
          })),
        }
      }
      return { kind: 'ok', results: [] }
    })

    expect((await db.local_ops.get(opA.op_id))?.status).toBe('rejected')
    expect(
      (await db.pending_marks.get(`patients:${existingPatientId}`))?.status,
    ).toBe('rejected')

    // Try again assigns fresh op_ids for chain and keeps record content/timestamps
    const newRootId = await retryRejectedOpChain('send-test', opA.op_id)
    expect(newRootId).not.toBe(opA.op_id)
    const retriedRoot = await db.local_ops.get(newRootId!)
    expect(retriedRoot?.status).toBe('pending')
    expect(retriedRoot?.created_at).toBe(opA.created_at)
    const retriedOps = await db.local_ops
      .where('status')
      .equals('pending')
      .toArray()
    expect(retriedOps).toHaveLength(2)
    const retriedChild = retriedOps.find((o) => o.op_id !== newRootId)!
    expect(retriedChild.depends_on_op_id).toBe(newRootId)

    // Reject again so we can test Set aside across dependent chain (including retriedChild!)
    await flushPendingOps('send-test', async ({ makerStaffId, ops }) => {
      if (makerStaffId === ADMIN_1.staffId) {
        return {
          kind: 'ok',
          results: ops.map((o) => ({
            op_id: o.op_id,
            status: 'rejected',
            reason: 'forbidden_role',
          })),
        }
      }
      return { kind: 'ok', results: [] }
    })

    await setAsideRejectedOpChain('send-test', {
      rejectedOpId: newRootId!,
      admin: ADMIN_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      reason: 'Entered again manually',
    })

    // Patient restored to server shadow ('Original Name', 'Buea'), mark cleared, and op.set_aside queued for both!
    const restored = await db.patients.get(existingPatientId)
    expect(restored?.full_name).toBe('Original Name')
    expect(restored?.address).toBe('Buea')
    expect(
      await db.pending_marks.get(`patients:${existingPatientId}`),
    ).toBeUndefined()

    const pendingSetAsides = await db.local_ops
      .where('status')
      .equals('pending')
      .toArray()
    expect(pendingSetAsides.every((o) => o.type === 'op.set_aside')).toBe(true)
    expect(pendingSetAsides.map((o) => o.payload.refused_op_id).sort()).toEqual(
      [retriedChild.op_id, newRootId!].sort(),
    )
  })

  it('keeps ops unmarked on transient failure or 20s timeout and retries at 2, 5, 15, then 60 seconds', async () => {
    const db = await seedTestDb('send-test')
    const op = await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: {
        full_name: 'Retry Patient',
        sex: 'male',
      },
    })

    // Transient failure in flushPendingOps keeps op unmarked as 'pending'
    const transientRes = await flushPendingOps('send-test', async () => ({
      kind: 'transient_error',
      reason: 'timeout_or_network',
    }))
    expect(transientRes.transientFailed).toBe(true)
    const afterFailure = await db.local_ops.get(op.op_id)
    expect(afterFailure?.status).toBe('pending')
    expect(afterFailure?.attempts).toBe(0)

    // RetryBackoffScheduler fires at 2s, 5s, 15s, then 60s and resets after success
    vi.useFakeTimers()
    try {
      let attempt = 0
      const scheduler = new RetryBackoffScheduler(async () => {
        attempt += 1
        return attempt >= 5
      })

      await scheduler.triggerNow()
      expect(attempt).toBe(1)

      await vi.advanceTimersByTimeAsync(1999)
      expect(attempt).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(attempt).toBe(2)

      await vi.advanceTimersByTimeAsync(5000)
      expect(attempt).toBe(3)

      await vi.advanceTimersByTimeAsync(15000)
      expect(attempt).toBe(4)

      await vi.advanceTimersByTimeAsync(59999)
      expect(attempt).toBe(4)
      await vi.advanceTimersByTimeAsync(1)
      expect(attempt).toBe(5)

      scheduler.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
