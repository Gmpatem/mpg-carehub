import { beforeEach, describe, expect, it } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import { computeVisitSummaryRecord } from '@/rules/cashier'
import {
  enqueueAndApplyOp,
  enqueueBillItemsAndPaymentAtomic,
} from '@/sync/localApply'
import { applyPullPage } from '@/sync/pullApply'
import { setAsideRejectedOpChain } from '@/sync/sender'

const CODE = 'stage4-local'
const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const DEVICE_ID = '10000000-dddd-4000-8000-000000000001'
const STAFF_CASHIER = {
  staffId: '11111111-1111-4111-8111-000000000001',
  username: 'grace',
  fullName: 'Grace Ndi',
}
const STAFF_ADMIN = {
  staffId: '11111111-1111-4111-8111-000000000005',
  username: 'admin',
  fullName: 'Admin User',
}

async function seedBase() {
  await deleteHospitalDb(CODE)
  const db = getHospitalDb(CODE)
  await db.device_settings.put({
    key: 'computer',
    value: {
      device_id: DEVICE_ID,
      device_number: 2,
      label: 'Cashier 2',
      department: 'cashier',
      clinic_id: CLINIC_ID,
      sound_enabled: true,
    },
  })
  await db.device_settings.put({
    key: 'reserved_numbers',
    value: { patient: [10, 11, 12], visit: [101, 102, 103] },
  })
  await db.patients.put({
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    clinic_id: CLINIC_ID,
    patient_number: 'P-0001',
    full_name: 'Alice Mbarga',
    phone: '670000001',
    sex: 'female',
    birth_date: '1990-01-01',
    birth_date_is_estimated: false,
    is_unknown_patient: false,
    address: null,
    next_of_kin: null,
    created_by: STAFF_CASHIER.staffId,
    created_at: '2026-12-25T08:00:00.000Z',
    seq: 1,
    search_tokens: ['alice', 'mbarga'],
  })
  return db
}

async function assertTotalsMatchRecompute(
  db: ReturnType<typeof getHospitalDb>,
) {
  const visits = await db.visits.toArray()
  for (const v of visits) {
    const [items, pays, cached] = await Promise.all([
      db.bill_items.where('visit_id').equals(v.id).toArray(),
      db.payments.where('visit_id').equals(v.id).toArray(),
      db.visit_totals.get(v.id),
    ])
    const expected = computeVisitSummaryRecord(v, items, pays)
    expect(cached).toMatchObject(expected)
  }
}

describe('Stage 4 Step 2 local data invariants', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
  })

  it('keeps visit_totals in sync across local ops, atomic draft save+pay, pulls, and set-aside', async () => {
    const db = await seedBase()

    // 1. Open visit with reserved visit number V-00101
    const openOp = await enqueueAndApplyOp(CODE, {
      type: 'visit.open',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        id: 'eeeeeeee-0000-4000-8000-000000000001',
        patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        opened_at: '2026-12-25T09:00:00.000Z',
        is_walk_in: false,
        buyer_name: null,
        is_emergency: true,
        items: [
          {
            id: 'ffffffff-0000-4000-8000-000000000001',
            kind: 'service',
            service_id: 'bbbbbbbb-0000-4000-8000-000000000001',
            product_id: null,
            name: 'Unpriced care',
            unit_name: 'service',
            unit_size: 1,
            quantity: 2,
            unit_price: null,
            amount: null,
            given_at: null,
          },
        ],
      },
    })
    expect(openOp.payload.visit_number).toBe('V-00101')
    expect(
      (await db.visit_totals.get('eeeeeeee-0000-4000-8000-000000000001'))
        ?.missing_prices,
    ).toBe(1)
    await assertTotalsMatchRecompute(db)

    // 2. Atomic items + payment save clears draft and produces ordered ops with C2-00001
    await db.drafts.put({
      key: `${STAFF_CASHIER.staffId}:bill:eeeeeeee-0000-4000-8000-000000000001`,
      staff_id: STAFF_CASHIER.staffId,
      screen: 'bill:eeeeeeee-0000-4000-8000-000000000001',
      data: { items: [{ name: 'Consult' }] },
      updated_at: '2026-12-25T09:05:00.000Z',
    })
    const batch = await enqueueBillItemsAndPaymentAtomic(CODE, {
      clinicId: CLINIC_ID,
      visitId: 'eeeeeeee-0000-4000-8000-000000000001',
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      items: [
        {
          id: 'ffffffff-0000-4000-8000-000000000002',
          kind: 'service',
          service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
          product_id: null,
          name: 'Consult',
          unit_name: 'service',
          unit_size: 1,
          quantity: 1,
          unit_price: 5000,
          amount: 5000,
          given_at: null,
        },
      ],
      payment: {
        id: '77777777-0000-4000-8000-000000000001',
        kind: 'payment',
        method: 'cash',
        amount: 3000,
        reference: null,
      },
      clearDraftScreen: 'bill:eeeeeeee-0000-4000-8000-000000000001',
    })
    expect(batch.itemsOp).not.toBeNull()
    expect(batch.paymentOp).not.toBeNull()
    expect(batch.paymentOp!.local_seq).toBeGreaterThan(batch.itemsOp!.local_seq)
    expect(batch.paymentOp!.depends_on_op_id).toBe(batch.itemsOp!.op_id)
    expect(batch.paymentRecord!.receipt_number).toBe('C2-00001')
    expect(await db.drafts.count()).toBe(0)
    await assertTotalsMatchRecompute(db)

    // 3. Refund takes C2-00002; Correct takes C2-00003 and C2-00004
    const refundOp = await enqueueAndApplyOp(CODE, {
      type: 'payment.refund',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        id: '77777777-0000-4000-8000-000000000002',
        visit_id: 'eeeeeeee-0000-4000-8000-000000000001',
        corrects_payment_id: '77777777-0000-4000-8000-000000000001',
        amount: 1000,
        reason: 'Partial refund',
      },
    })
    expect(refundOp.payload.receipt_number).toBe('C2-00002')
    await assertTotalsMatchRecompute(db)

    const corrOp = await enqueueAndApplyOp(CODE, {
      type: 'payment.correct',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        visit_id: 'eeeeeeee-0000-4000-8000-000000000001',
        corrects_payment_id: '77777777-0000-4000-8000-000000000001',
        new_method: 'mtn_momo',
        new_amount: 4000,
        reason: 'Fix method',
      },
    })
    expect(corrOp.payload.correction_receipt_number).toBe('C2-00003')
    expect(corrOp.payload.new_receipt_number).toBe('C2-00004')
    await assertTotalsMatchRecompute(db)

    // 4. Reject and set aside corrOp -> visit_totals reverts atomically
    await db.local_ops.update(corrOp.op_id, {
      status: 'rejected',
      reason: 'invalid_content',
    })
    await setAsideRejectedOpChain(CODE, {
      rejectedOpId: corrOp.op_id,
      admin: STAFF_ADMIN,
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      reason: 'Wrong entry',
    })
    await assertTotalsMatchRecompute(db)

    // 5. Pull page updates visit_totals in the same transaction
    await applyPullPage(CODE, {
      data_version: 1,
      last_seq: 50,
      next_seq: 50,
      has_more: false,
      server_time: '2026-12-25T10:00:00.000Z',
      changes: [
        {
          table: 'visits',
          seq: 50,
          row: {
            id: 'eeeeeeee-0000-4000-8000-000000000099',
            clinic_id: CLINIC_ID,
            patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
            visit_number: 'V-00999',
            opened_at: '2026-12-25T10:00:00.000Z',
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            admitted_at: null,
            room_charge_rule: null,
            discharged_at: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T10:00:00.000Z',
            seq: 50,
          },
        },
        {
          table: 'bill_items',
          seq: 50,
          row: {
            id: 'ffffffff-0000-4000-8000-000000000099',
            clinic_id: CLINIC_ID,
            visit_id: 'eeeeeeee-0000-4000-8000-000000000099',
            kind: 'service',
            service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
            product_id: null,
            name: 'Lab test',
            unit_name: 'service',
            unit_size: 1,
            quantity: 1,
            unit_price: 2500,
            amount: 2500,
            given_at: null,
            cancelled_at: null,
            cancelled_by: null,
            cancel_reason: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T10:00:00.000Z',
            seq: 50,
          },
        },
      ],
    })
    await assertTotalsMatchRecompute(db)
  })

  it('backfills visit_totals in chunks when visit_totals_rebuild_pending is set', async () => {
    const db = await seedBase()
    await db.visits.put({
      id: 'eeeeeeee-0000-4000-8000-000000000201',
      clinic_id: CLINIC_ID,
      patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
      visit_number: 'V-00201',
      opened_at: '2026-12-25T07:00:00.000Z',
      is_walk_in: false,
      buyer_name: null,
      is_emergency: false,
      admitted_at: null,
      room_charge_rule: null,
      discharged_at: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-25T07:00:00.000Z',
      seq: 2,
    })
    await db.bill_items.put({
      id: 'ffffffff-0000-4000-8000-000000000201',
      clinic_id: CLINIC_ID,
      visit_id: 'eeeeeeee-0000-4000-8000-000000000201',
      kind: 'service',
      service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
      product_id: null,
      name: 'Backfill item',
      unit_name: 'service',
      unit_size: 1,
      quantity: 3,
      unit_price: 1000,
      amount: 3000,
      given_at: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-25T07:00:00.000Z',
      seq: 2,
    })
    await db.device_settings.put({
      key: 'visit_totals_rebuild_pending',
      value: true,
    })
    await backfillVisitTotalsIfPending(CODE, 1)
    expect(
      (await db.visit_totals.get('eeeeeeee-0000-4000-8000-000000000201'))
        ?.total,
    ).toBe(3000)
    expect(
      await db.device_settings.get('visit_totals_rebuild_pending'),
    ).toBeUndefined()
  })
})
