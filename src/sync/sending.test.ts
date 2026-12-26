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

  it('Item 1: stops round on transient error and holds back dependent ops after rejected, later, or auth_ended batches', async () => {
    const db = await seedTestDb('send-test')
    const patientId = '66666666-6666-4666-8666-666666666666'
    await db.patients.put({
      id: patientId,
      clinic_id: CLINIC_ID,
      patient_number: 'P-0200',
      full_name: 'Initial Patient',
      phone: null,
      sex: 'female',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: CASHIER_2.staffId,
      created_at: '2026-12-24T07:00:00.000Z',
      seq: 10,
    })

    // Case A: Daniel renames P, then Grace renames P -> Daniel's batch gets 503 -> Grace's batch MUST NOT run in same round
    const danielOp = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_2,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: { id: patientId, full_name: 'Daniel Rename' },
    })
    const graceOp = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: { id: patientId, full_name: 'Grace Rename' },
    })
    expect(graceOp.depends_on_op_id).toBe(danielOp.op_id)

    const sentBatches: string[][] = []
    const res503 = await flushPendingOps('send-test', async ({ ops }) => {
      sentBatches.push(ops.map((o) => o.op_id))
      return { kind: 'transient_error', reason: '503 Service Unavailable' }
    })
    expect(res503.transientFailed).toBe(true)
    expect(sentBatches).toHaveLength(1)
    expect(sentBatches[0]).toEqual([danielOp.op_id])

    // Case B: Daniel's batch fails with 'rejected' (or 'later' / 'auth_ended'), Grace has graceOp (dependent on danielOp) + graceOtherOp (unrelated)
    const graceOtherOp = await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: { full_name: 'Unrelated Patient', sex: 'male' },
    })

    const sentAfterReject: string[][] = []
    await flushPendingOps('send-test', async ({ makerStaffId, ops }) => {
      sentAfterReject.push(ops.map((o) => o.op_id))
      if (makerStaffId === CASHIER_2.staffId) {
        return {
          kind: 'ok',
          results: ops.map((o) => ({
            op_id: o.op_id,
            status: 'rejected',
            reason: 'forbidden_role',
          })),
        }
      }
      return {
        kind: 'ok',
        results: ops.map((o) => ({ op_id: o.op_id, status: 'ok', seq: 99 })),
      }
    })
    expect(sentAfterReject).toEqual([[danielOp.op_id], [graceOtherOp.op_id]])
  })

  it('Item 2: orders ops by monotonic local_seq rather than wall-clock created_at (even when clock moves backward)', async () => {
    const db = await seedTestDb('send-test')
    const p1 = '77777777-7777-4777-8777-777777777777'
    await db.patients.put({
      id: p1,
      clinic_id: CLINIC_ID,
      patient_number: 'P-0300',
      full_name: 'Seeded',
      phone: null,
      sex: 'male',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: CASHIER_1.staffId,
      created_at: '2026-12-24T07:00:00.000Z',
      seq: 1,
    })

    const opFirst = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      createdAt: '2026-12-24T12:00:00.000Z',
      payload: { id: p1, full_name: 'First At Noon' },
    })
    // Simulate clock moved back 2 hours before second edit
    const opSecond = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: CASHIER_2,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      createdAt: '2026-12-24T10:00:00.000Z',
      payload: { id: p1, full_name: 'Second Clock Back' },
    })

    expect((opFirst as { local_seq?: number }).local_seq).toBe(1)
    expect((opSecond as { local_seq?: number }).local_seq).toBe(2)

    const sendOrder: string[] = []
    await flushPendingOps('send-test', async ({ ops }) => {
      sendOrder.push(...ops.map((o) => o.op_id))
      return {
        kind: 'ok',
        results: ops.map((o, i) => ({
          op_id: o.op_id,
          status: 'ok',
          seq: 100 + i,
        })),
      }
    })
    expect(sendOrder).toEqual([opFirst.op_id, opSecond.op_id])
  })

  it('Item 11: validates op.set_aside payload (<=240 chars) via Zod before deleting local op or shadow', async () => {
    const db = await seedTestDb('send-test')
    const p1 = '88888888-8888-4888-8888-888888888888'
    await db.patients.put({
      id: p1,
      clinic_id: CLINIC_ID,
      patient_number: 'P-0400',
      full_name: 'Original Name',
      phone: null,
      sex: 'male',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: CASHIER_1.staffId,
      created_at: '2026-12-24T07:00:00.000Z',
      seq: 5,
    })

    const badOp = await enqueueAndApplyOp('send-test', {
      type: 'patient.update',
      maker: ADMIN_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      payload: { id: p1, full_name: 'Rejected Edit' },
    })
    await flushPendingOps('send-test', async ({ ops }) => ({
      kind: 'ok',
      results: ops.map((o) => ({
        op_id: o.op_id,
        status: 'rejected',
        reason: 'forbidden_role',
      })),
    }))

    await expect(
      setAsideRejectedOpChain('send-test', {
        rejectedOpId: badOp.op_id,
        admin: ADMIN_1,
        clinicId: CLINIC_ID,
        deviceId: DEVICE_ID,
        reason: 'r'.repeat(241),
      }),
    ).rejects.toThrow()

    // Rejected op, mark, and edited patient row stay untouched when reason fails Zod check
    expect((await db.local_ops.get(badOp.op_id))?.status).toBe('rejected')
    expect((await db.pending_marks.get(`patients:${p1}`))?.status).toBe(
      'rejected',
    )
    expect((await db.patients.get(p1))?.full_name).toBe('Rejected Edit')
  })

  it('Stage 3 Step 1.1: deletes the form draft atomically in the same Dexie transaction that saves the record and op', async () => {
    const db = await seedTestDb('send-test')
    const { savePersonDraft, readPersonDraft } = await import('@/db/drafts')
    await savePersonDraft('send-test', CASHIER_1.staffId, 'patient-new', {
      fullName: 'Draft Patient',
    })
    expect(
      await readPersonDraft('send-test', CASHIER_1.staffId, 'patient-new'),
    ).not.toBeNull()

    await enqueueAndApplyOp('send-test', {
      type: 'patient.create',
      maker: CASHIER_1,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      clearDraftScreen: 'patient-new',
      payload: { full_name: 'Saved Patient', sex: 'female' },
    })

    // Draft must ALREADY be gone immediately when enqueueAndApplyOp resolves (no 300ms delay)
    expect(
      await readPersonDraft('send-test', CASHIER_1.staffId, 'patient-new'),
    ).toBeNull()
    expect(
      await db.patients.where('full_name').equals('Saved Patient').count(),
    ).toBe(1)
    expect(await db.local_ops.count()).toBe(1)
  })

  it('Item 3: refused visit.admit, visit.change_bed, and visit.discharge revert local rows and totals immediately', async () => {
    const db = await seedTestDb('send-test')
    const { admitVisitOp, changeBedOp, dischargeVisitOp } =
      await import('@/sync/admissionApply')
    const wardId = '99999999-0000-4000-8000-000000000001'
    const privId = '99999999-0000-4000-8000-000000000002'
    const visitId = '88888888-0000-4000-8000-000000000001'
    await db.clinics.put({
      id: CLINIC_ID,
      code: 'send-test',
      name: 'Send Test Clinic',
      short_name: 'STC',
      brand_colour: 'green',
      currency: 'XAF',
      time_zone: 'Africa/Douala',
      payment_methods: ['cash'],
      modules: { pharmacy: true, inventory: true },
      room_charge_rule: 'per_night',
      allow_unpaid_dispense: false,
      expiry_warning_days: 90,
      cash_handover_enabled: true,
      cash_handover_from: null,
      address: null,
      phone: null,
      receipt_footer: null,
      logo_url: null,
      is_sample: false,
      seq: 1,
    } as never)
    await db.services.bulkPut([
      {
        id: wardId,
        clinic_id: CLINIC_ID,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: CASHIER_1.staffId,
        created_at: '2026-12-20T08:00:00.000Z',
        seq: 2,
      },
      {
        id: privId,
        clinic_id: CLINIC_ID,
        name: 'Private room',
        category: 'room',
        price: 10000,
        active: true,
        created_by: CASHIER_1.staffId,
        created_at: '2026-12-20T08:00:00.000Z',
        seq: 3,
      },
    ])
    await db.visits.put({
      id: visitId,
      clinic_id: CLINIC_ID,
      visit_number: 'V-00001',
      patient_id: null,
      is_walk_in: false,
      is_emergency: false,
      buyer_name: null,
      opened_at: '2026-12-20T08:00:00.000Z',
      admitted_at: null,
      discharged_at: null,
      room_charge_rule: null,
      created_by: CASHIER_1.staffId,
      created_at: '2026-12-20T08:00:00.000Z',
      seq: 4,
    })

    // 1. Refused visit.admit
    const admitOp = await admitVisitOp({
      hospitalCode: 'send-test',
      clinicId: CLINIC_ID,
      staffId: CASHIER_1.staffId,
      deviceId: DEVICE_ID,
      visitId,
      roomServiceId: wardId,
      bedLabel: 'B1',
      admittedAt: '2026-12-20T12:00:00.000Z',
    })
    expect((await db.visits.get(visitId))?.admitted_at).not.toBeNull()
    expect(await db.bed_stays.where('visit_id').equals(visitId).count()).toBe(1)

    await flushPendingOps('send-test', async () => ({
      kind: 'ok',
      results: [
        {
          op_id: admitOp.op_id,
          status: 'rejected',
          reason: 'already_admitted',
        },
      ],
    }))
    expect((await db.visits.get(visitId))?.admitted_at).toBeNull()
    expect(await db.bed_stays.where('visit_id').equals(visitId).count()).toBe(0)
    expect((await db.local_ops.get(admitOp.op_id))?.status).toBe('rejected')

    // Simulate server accepted admission
    const stayId = '77777777-0000-4000-8000-000000000001'
    await db.visits.update(visitId, {
      admitted_at: '2026-12-20T12:00:00.000Z',
      room_charge_rule: 'per_night',
      seq: 5,
    })
    await db.bed_stays.put({
      id: stayId,
      clinic_id: CLINIC_ID,
      visit_id: visitId,
      room_service_id: wardId,
      bed_label: 'B1',
      started_at: '2026-12-20T12:00:00.000Z',
      ended_at: null,
      price_per_night: 5000,
      created_by: CASHIER_1.staffId,
      created_at: '2026-12-20T12:00:00.000Z',
      seq: 6,
    })

    // 2. Refused visit.change_bed
    const bedOp = await changeBedOp({
      hospitalCode: 'send-test',
      clinicId: CLINIC_ID,
      staffId: CASHIER_1.staffId,
      deviceId: DEVICE_ID,
      visitId,
      roomServiceId: privId,
      bedLabel: 'P1',
      changedAt: '2026-12-21T12:00:00.000Z',
    })
    expect(await db.bed_stays.where('visit_id').equals(visitId).count()).toBe(2)

    await flushPendingOps('send-test', async () => ({
      kind: 'ok',
      results: [
        { op_id: bedOp.op_id, status: 'rejected', reason: 'not_admitted' },
      ],
    }))
    const staysAfter = await db.bed_stays
      .where('visit_id')
      .equals(visitId)
      .toArray()
    expect(staysAfter).toHaveLength(1)
    expect(staysAfter[0].id).toBe(stayId)
    expect(staysAfter[0].ended_at).toBeNull()

    // 3. Refused visit.discharge (even after server room item arrives via shadow)
    const disOp = await dischargeVisitOp({
      hospitalCode: 'send-test',
      clinicId: CLINIC_ID,
      staffId: CASHIER_1.staffId,
      deviceId: DEVICE_ID,
      visitId,
      dischargedAt: '2026-12-23T12:00:00.000Z',
    })
    expect(await db.bill_items.where('visit_id').equals(visitId).count()).toBe(
      1,
    )

    await flushPendingOps('send-test', async () => ({
      kind: 'ok',
      results: [
        {
          op_id: disOp.op_id,
          status: 'rejected',
          reason: 'already_discharged',
        },
      ],
    }))
    expect((await db.visits.get(visitId))?.discharged_at).toBeNull()
    expect(await db.bill_items.where('visit_id').equals(visitId).count()).toBe(
      0,
    )
    expect((await db.visit_totals.get(visitId))?.total).toBe(0)
  })
})
