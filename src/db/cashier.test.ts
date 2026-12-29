import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { hospitalDbName } from '@/config/hospital'
import { closeHospitalDb, deleteHospitalDb, getHospitalDb } from '@/db/database'
import {
  backfillVisitTotalsIfPending,
  recomputeVisitTotalsInTx,
} from '@/db/visitTotals'
import { readBillSnapshotForPrint } from '@/db/cashier'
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

  it('rejects new items on a paid or refunded walk-in atomically and permits a converted patient bill', async () => {
    const db = await seedBase()
    const visitId = crypto.randomUUID()
    const item = () => ({
      id: crypto.randomUUID(),
      kind: 'product',
      service_id: null,
      product_id: crypto.randomUUID(),
      name: 'Test capsules',
      unit_name: 'capsule',
      unit_size: 1,
      quantity: 1,
      unit_price: 100,
      amount: 100,
      given_at: null,
    })
    await enqueueAndApplyOp(CODE, {
      type: 'visit.open',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        id: visitId,
        patient_id: null,
        is_walk_in: true,
        is_emergency: false,
        opened_at: new Date().toISOString(),
        items: [item()],
      },
    })
    const paid = await enqueueBillItemsAndPaymentAtomic(CODE, {
      clinicId: CLINIC_ID,
      visitId,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      items: [],
      payment: { kind: 'payment', method: 'cash', amount: 100 },
    })
    const before = {
      items: await db.bill_items.count(),
      payments: await db.payments.count(),
      ops: await db.local_ops.count(),
      receipt: await db.device_settings.get('receipt_seq'),
    }
    await expect(
      enqueueBillItemsAndPaymentAtomic(CODE, {
        clinicId: CLINIC_ID,
        visitId,
        maker: STAFF_CASHIER,
        items: [item()],
        payment: { kind: 'payment', method: 'cash', amount: 100 },
      }),
    ).rejects.toThrow('walk_in_sale_closed')
    await expect(
      enqueueAndApplyOp(CODE, {
        type: 'bill.add_items',
        clinicId: CLINIC_ID,
        maker: STAFF_CASHIER,
        payload: { visit_id: visitId, items: [item()] },
      }),
    ).rejects.toThrow('walk_in_sale_closed')
    expect(await db.bill_items.count()).toBe(before.items)
    expect(await db.payments.count()).toBe(before.payments)
    expect(await db.local_ops.count()).toBe(before.ops)
    expect(await db.device_settings.get('receipt_seq')).toEqual(before.receipt)
    await db.payments.put({
      ...paid.paymentRecord!,
      id: crypto.randomUUID(),
      kind: 'refund',
      amount: -100,
      corrects_payment_id: paid.paymentRecord!.id,
    })
    await expect(
      enqueueBillItemsAndPaymentAtomic(CODE, {
        clinicId: CLINIC_ID,
        visitId,
        maker: STAFF_CASHIER,
        items: [item()],
      }),
    ).rejects.toThrow('walk_in_sale_closed')
    await db.visits.update(visitId, {
      is_walk_in: false,
      patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    })
    await enqueueBillItemsAndPaymentAtomic(CODE, {
      clinicId: CLINIC_ID,
      visitId,
      maker: STAFF_CASHIER,
      items: [item()],
    })
    expect(await db.bill_items.count()).toBe(before.items + 1)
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

  it('keeps visit_totals exact across mixed cancels, prices, refunds, corrections, and remote pull of all kinds', async () => {
    const db = await seedBase()
    const visitId = 'eeeeeeee-0000-4000-8000-000000000301'
    await enqueueAndApplyOp(CODE, {
      type: 'visit.open',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        id: visitId,
        patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        opened_at: '2026-12-25T08:00:00.000Z',
        is_walk_in: false,
        buyer_name: null,
        is_emergency: true,
        items: [
          {
            id: 'ffffffff-0000-4000-8000-000000000301',
            kind: 'service',
            service_id: 'bbbbbbbb-0000-4000-8000-000000000001',
            product_id: null,
            name: 'Unpriced suture',
            unit_name: 'service',
            unit_size: 1,
            quantity: 2,
            unit_price: null,
            amount: null,
            given_at: null,
          },
          {
            id: 'ffffffff-0000-4000-8000-000000000302',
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
      },
    })
    await assertTotalsMatchRecompute(db)

    // Admin sets price -> total becomes 2*1500 + 5000 = 8000
    await enqueueAndApplyOp(CODE, {
      type: 'bill.set_price',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_ADMIN,
      payload: {
        bill_item_id: 'ffffffff-0000-4000-8000-000000000301',
        unit_price: 1500,
      },
    })
    expect((await db.visit_totals.get(visitId))?.total).toBe(8000)
    expect((await db.visit_totals.get(visitId))?.missing_prices).toBe(0)
    await assertTotalsMatchRecompute(db)

    // Cancel Consult -> total becomes 3000
    await enqueueAndApplyOp(CODE, {
      type: 'bill.cancel_item',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        bill_item_id: 'ffffffff-0000-4000-8000-000000000302',
        reason: 'Wrong line',
      },
    })
    expect((await db.visit_totals.get(visitId))?.total).toBe(3000)
    await assertTotalsMatchRecompute(db)

    // Receive remote payment (5000), remote refund (-1500), remote correction (-5000 + 3000)
    await applyPullPage(CODE, {
      data_version: 1,
      last_seq: 90,
      next_seq: 90,
      has_more: false,
      server_time: '2026-12-25T10:00:00.000Z',
      changes: [
        {
          table: 'payments',
          seq: 88,
          row: {
            id: '77777777-0000-4000-8000-000000000301',
            clinic_id: CLINIC_ID,
            visit_id: visitId,
            receipt_number: 'C2-00301',
            kind: 'payment',
            method: 'cash',
            amount: 5000,
            reference: null,
            corrects_payment_id: null,
            reason: null,
            taken_at: '2026-12-25T09:10:00.000Z',
            device_id: DEVICE_ID,
            closing_id: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T09:10:00.000Z',
            seq: 88,
          },
        },
        {
          table: 'payments',
          seq: 89,
          row: {
            id: '77777777-0000-4000-8000-000000000302',
            clinic_id: CLINIC_ID,
            visit_id: visitId,
            receipt_number: 'C2-00302',
            kind: 'refund',
            method: 'cash',
            amount: -1500,
            reference: null,
            corrects_payment_id: '77777777-0000-4000-8000-000000000301',
            reason: 'Remote refund',
            taken_at: '2026-12-25T09:20:00.000Z',
            device_id: DEVICE_ID,
            closing_id: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T09:20:00.000Z',
            seq: 89,
          },
        },
        {
          table: 'payments',
          seq: 90,
          row: {
            id: '77777777-0000-4000-8000-000000000303',
            clinic_id: CLINIC_ID,
            visit_id: visitId,
            receipt_number: 'C2-00303',
            kind: 'correction',
            method: 'cash',
            amount: -5000,
            reference: null,
            corrects_payment_id: '77777777-0000-4000-8000-000000000301',
            reason: 'Remote correction reversal',
            taken_at: '2026-12-25T09:10:00.000Z',
            device_id: DEVICE_ID,
            closing_id: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T09:25:00.000Z',
            seq: 90,
          },
        },
        {
          table: 'payments',
          seq: 90,
          row: {
            id: '77777777-0000-4000-8000-000000000304',
            clinic_id: CLINIC_ID,
            visit_id: visitId,
            receipt_number: 'C2-00304',
            kind: 'payment',
            method: 'mtn_momo',
            amount: 3000,
            reference: 'MOMO-REM',
            corrects_payment_id: '77777777-0000-4000-8000-000000000301',
            reason: 'Remote correction replacement',
            taken_at: '2026-12-25T09:10:00.000Z',
            device_id: DEVICE_ID,
            closing_id: null,
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T09:25:00.000Z',
            seq: 90,
          },
        },
        {
          table: 'bill_items',
          seq: 90,
          row: {
            id: 'ffffffff-0000-4000-8000-000000000301',
            clinic_id: CLINIC_ID,
            visit_id: visitId,
            kind: 'service',
            service_id: 'bbbbbbbb-0000-4000-8000-000000000001',
            product_id: null,
            name: 'Unpriced suture',
            unit_name: 'service',
            unit_size: 1,
            quantity: 2,
            unit_price: 1500,
            amount: 3000,
            given_at: null,
            cancelled_at: '2026-12-25T09:30:00.000Z',
            cancelled_by: STAFF_CASHIER.staffId,
            cancel_reason: 'Remote cancel',
            created_by: STAFF_CASHIER.staffId,
            created_at: '2026-12-25T08:00:00.000Z',
            seq: 90,
          },
        },
      ],
    })
    await assertTotalsMatchRecompute(db)
  })

  it('upgrades a Stage 3 (Dexie v5) database with unsent ops to v6 without losing data and builds visit_totals', async () => {
    const upCode = 'stage3-upgrade-v5'
    await deleteHospitalDb(upCode)

    // Create a genuine v5 database matching Stage 3 schema before visit_totals existed
    const legacy = new Dexie(hospitalDbName(upCode))
    legacy.version(5).stores({
      clinics: '&id, code, seq',
      staff: '&id, clinic_id, user_id, username, active, seq',
      devices: '&id, clinic_id, device_number, department, seq',
      patients:
        '&id, clinic_id, patient_number, full_name, phone, seq, created_at, *search_tokens',
      visits:
        '&id, clinic_id, patient_id, visit_number, opened_at, admitted_at, discharged_at, seq',
      services: '&id, clinic_id, category, active, seq',
      products: '&id, clinic_id, name, active, seq',
      product_units: '&id, clinic_id, product_id, active, seq',
      product_barcodes:
        '&id, clinic_id, product_id, unit_id, code, active, seq',
      bed_stays: '&id, clinic_id, visit_id, seq',
      bill_items: '&id, clinic_id, visit_id, seq',
      cash_closings: '&id, clinic_id, cashier_id, device_id, closed_at, seq',
      payments:
        '&id, clinic_id, visit_id, receipt_number, taken_at, closing_id, seq',
      batches: '&id, clinic_id, product_id, expiry_date, seq',
      stock_documents: '&id, clinic_id, kind, doc_date, seq',
      dispenses: '&id, clinic_id, visit_id, bill_item_id, seq',
      stock_movements: '&id, clinic_id, product_id, batch_id, location, seq',
      stock_levels:
        '&id, clinic_id, product_id, batch_id, location, [clinic_id+product_id+location], seq',
      issues: '&id, clinic_id, kind, record_id, resolved_at, seq',
      local_ops:
        '&op_id, status, seq, created_at, local_seq, maker_staff_id, [status+created_at], [status+local_seq]',
      pending_marks: '&key, table, record_id, op_id, status',
      server_shadows: '&key, table, record_id, seq',
      drafts: '&key, staff_id, screen, updated_at',
      device_settings: '&key',
      local_staff_auth: '&staff_id, user_id, username, last_unlocked_at',
      local_app_errors: '&id, sent_at, occurred_at',
    })
    await legacy.open()
    await legacy.table('patients').put({
      id: 'pt-legacy',
      clinic_id: CLINIC_ID,
      patient_number: 'P-0050',
      full_name: 'Legacy Patient',
      phone: null,
      sex: 'male',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-20T08:00:00.000Z',
      seq: 5,
      search_tokens: ['legacy', 'patient'],
    })
    await legacy.table('visits').put({
      id: 'v-legacy',
      clinic_id: CLINIC_ID,
      patient_id: 'pt-legacy',
      visit_number: 'V-00050',
      opened_at: '2026-12-20T08:00:00.000Z',
      is_walk_in: false,
      buyer_name: null,
      is_emergency: false,
      admitted_at: null,
      room_charge_rule: null,
      discharged_at: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-20T08:00:00.000Z',
      seq: 5,
    })
    await legacy.table('bill_items').put({
      id: 'bi-legacy',
      clinic_id: CLINIC_ID,
      visit_id: 'v-legacy',
      kind: 'service',
      service_id: 'svc-1',
      product_id: null,
      name: 'Consult',
      unit_name: 'service',
      unit_size: 1,
      quantity: 2,
      unit_price: 2500,
      amount: 5000,
      given_at: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-20T08:05:00.000Z',
      seq: 5,
    })
    await legacy.table('payments').put({
      id: 'p-legacy',
      clinic_id: CLINIC_ID,
      visit_id: 'v-legacy',
      receipt_number: 'C1-00050',
      kind: 'payment',
      method: 'cash',
      amount: 2000,
      reference: null,
      corrects_payment_id: null,
      reason: null,
      taken_at: '2026-12-20T08:10:00.000Z',
      device_id: DEVICE_ID,
      closing_id: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-20T08:10:00.000Z',
      seq: 5,
    })
    await legacy.table('local_ops').put({
      op_id: 'op-legacy-unsent',
      type: 'patient.update',
      device_id: DEVICE_ID,
      created_at: '2026-12-20T08:15:00.000Z',
      local_seq: 1,
      payload: { id: 'pt-legacy', address: 'Buea' },
      maker_staff_id: STAFF_CASHIER.staffId,
      maker_name: STAFF_CASHIER.fullName,
      maker_username: STAFF_CASHIER.username,
      status: 'pending',
      seq: null,
      reason: null,
      detail: null,
      depends_on_op_id: null,
      affected_records: [{ table: 'patients', id: 'pt-legacy' }],
      retry_after_pull: false,
      attempts: 0,
      sent_at: null,
    })
    await legacy.table('pending_marks').put({
      key: 'patients:pt-legacy',
      table: 'patients',
      record_id: 'pt-legacy',
      op_id: 'op-legacy-unsent',
      status: 'waiting',
    })
    legacy.close()

    // Now open with current CareHubDatabase (v6) and run chunked backfill
    const upgraded = getHospitalDb(upCode)
    await upgraded.open()
    expect(upgraded.verno).toBe(16)
    expect(
      (await upgraded.device_settings.get('visit_totals_rebuild_pending'))
        ?.value,
    ).toBe(true)
    await backfillVisitTotalsIfPending(upCode, 50)

    expect(await upgraded.patients.get('pt-legacy')).toBeDefined()
    expect(await upgraded.local_ops.get('op-legacy-unsent')).toMatchObject({
      status: 'pending',
    })
    expect(await upgraded.pending_marks.get('patients:pt-legacy')).toBeDefined()
    expect(await upgraded.visit_totals.get('v-legacy')).toMatchObject({
      total: 5000,
      paid: 2000,
      balance: 3000,
      status: 'part_paid',
      missing_prices: 0,
    })
    expect(
      await upgraded.device_settings.get('visit_totals_rebuild_pending'),
    ).toBeUndefined()
    closeHospitalDb(upCode)
    await deleteHospitalDb(upCode)
  })

  it('Point 8: skips already-saved bill item ids in enqueueBillItemsAndPaymentAtomic so two windows never duplicate items', async () => {
    const db = await seedBase()
    const visitId = 'eeeeeeee-0000-4000-8000-000000000801'
    await enqueueAndApplyOp(CODE, {
      type: 'visit.open',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      payload: {
        id: visitId,
        patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        opened_at: '2026-12-25T09:00:00.000Z',
        is_walk_in: false,
        buyer_name: null,
        is_emergency: false,
        items: [],
      },
    })

    const sharedItemId = 'ffffffff-0000-4000-8000-000000000801'
    const item = {
      id: sharedItemId,
      kind: 'service',
      service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
      product_id: null,
      name: 'Consult',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 2000,
      amount: 2000,
      given_at: null,
    }

    const first = await enqueueBillItemsAndPaymentAtomic(CODE, {
      clinicId: CLINIC_ID,
      visitId,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      items: [item],
    })
    expect(first.itemsOp).not.toBeNull()

    // Second window attempts to save the same item id again
    const second = await enqueueBillItemsAndPaymentAtomic(CODE, {
      clinicId: CLINIC_ID,
      visitId,
      deviceId: DEVICE_ID,
      maker: STAFF_CASHIER,
      items: [item],
    })
    expect(second.itemsOp).toBeNull()
    expect(await db.bill_items.where('visit_id').equals(visitId).count()).toBe(
      1,
    )
    expect((await db.visit_totals.get(visitId))?.total).toBe(2000)
  })

  it('PR5-followup Point 1: readBillSnapshotForPrint orders take-back before replacement even when replacement id sorts first', async () => {
    const db = await seedBase()
    const visitId = 'eeeeeeee-0000-4000-8000-000000000901'
    await db.visits.put({
      id: visitId,
      clinic_id: CLINIC_ID,
      patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
      visit_number: 'V-00901',
      opened_at: '2026-12-25T09:00:00.000Z',
      admitted_at: null,
      discharged_at: null,
      is_walk_in: false,
      buyer_name: null,
      is_emergency: false,
      room_charge_rule: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-25T09:00:00.000Z',
      seq: 1,
    })
    await db.bill_items.put({
      id: 'ffffffff-0000-4000-8000-000000000901',
      clinic_id: CLINIC_ID,
      visit_id: visitId,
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
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-25T09:00:00.000Z',
      seq: 1,
    })
    const origId = '11111111-0000-4000-8000-000000000901'
    const replId = '00000000-0000-4000-8000-000000000902'
    const revId = 'ffffffff-0000-4000-8000-000000000903'
    await db.payments.bulkPut([
      {
        id: origId,
        clinic_id: CLINIC_ID,
        visit_id: visitId,
        receipt_number: 'C1-00001',
        kind: 'payment',
        method: 'cash',
        amount: 3000,
        reference: null,
        corrects_payment_id: null,
        reason: null,
        taken_at: '2026-12-25T09:00:00.000Z',
        device_id: DEVICE_ID,
        closing_id: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T09:00:00.000Z',
        seq: 1,
      },
      {
        id: replId,
        clinic_id: CLINIC_ID,
        visit_id: visitId,
        receipt_number: 'C1-00003',
        kind: 'payment',
        method: 'cash',
        amount: 500,
        reference: null,
        corrects_payment_id: origId,
        reason: 'Typed wrongly',
        taken_at: '2026-12-25T09:00:00.000Z',
        device_id: DEVICE_ID,
        closing_id: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T09:05:00.000Z',
        seq: 2,
      },
      {
        id: revId,
        clinic_id: CLINIC_ID,
        visit_id: visitId,
        receipt_number: 'C1-00002',
        kind: 'correction',
        method: 'cash',
        amount: -3000,
        reference: null,
        corrects_payment_id: origId,
        reason: 'Typed wrongly',
        taken_at: '2026-12-25T09:00:00.000Z',
        device_id: DEVICE_ID,
        closing_id: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T09:05:00.000Z',
        seq: 2,
      },
    ])

    const snap = await readBillSnapshotForPrint(CODE, visitId)
    expect(snap?.payments.map((p) => p.id)).toEqual([origId, revId, replId])
  })

  it('PR5-followup Point 4: backfillVisitTotalsIfPending aggregates by full table scan without losing a payment saved mid-rebuild', async () => {
    const db = await seedBase()
    const v1 = 'eeeeeeee-0000-4000-8000-000000000401'
    const v2 = 'eeeeeeee-0000-4000-8000-000000000402'
    await db.visits.bulkPut([
      {
        id: v1,
        clinic_id: CLINIC_ID,
        patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        visit_number: 'V-00401',
        opened_at: '2026-12-25T08:00:00.000Z',
        admitted_at: null,
        discharged_at: null,
        is_walk_in: false,
        buyer_name: null,
        is_emergency: false,
        room_charge_rule: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T08:00:00.000Z',
        seq: 1,
      },
      {
        id: v2,
        clinic_id: CLINIC_ID,
        patient_id: 'aaaaaaaa-0000-4000-8000-000000000001',
        visit_number: 'V-00402',
        opened_at: '2026-12-25T08:05:00.000Z',
        admitted_at: null,
        discharged_at: null,
        is_walk_in: false,
        buyer_name: null,
        is_emergency: false,
        room_charge_rule: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T08:05:00.000Z',
        seq: 2,
      },
    ])
    await db.bill_items.bulkPut([
      {
        id: 'ffffffff-0000-4000-8000-000000000401',
        clinic_id: CLINIC_ID,
        visit_id: v1,
        kind: 'service',
        service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
        product_id: null,
        name: 'Lab',
        unit_name: 'test',
        unit_size: 1,
        quantity: 2,
        unit_price: 2500,
        amount: 5000,
        given_at: null,
        cancelled_at: null,
        cancelled_by: null,
        cancel_reason: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T08:01:00.000Z',
        seq: 1,
      },
      {
        id: 'ffffffff-0000-4000-8000-000000000402',
        clinic_id: CLINIC_ID,
        visit_id: v1,
        kind: 'service',
        service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
        product_id: null,
        name: 'Cancelled',
        unit_name: 'test',
        unit_size: 1,
        quantity: 1,
        unit_price: 1000,
        amount: 1000,
        given_at: null,
        cancelled_at: '2026-12-25T08:10:00.000Z',
        cancelled_by: STAFF_CASHIER.staffId,
        cancel_reason: 'Err',
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T08:02:00.000Z',
        seq: 2,
      },
      {
        id: 'ffffffff-0000-4000-8000-000000000403',
        clinic_id: CLINIC_ID,
        visit_id: v2,
        kind: 'service',
        service_id: 'bbbbbbbb-0000-4000-8000-000000000002',
        product_id: null,
        name: 'Unpriced',
        unit_name: 'test',
        unit_size: 1,
        quantity: 1,
        unit_price: null,
        amount: null,
        given_at: null,
        cancelled_at: null,
        cancelled_by: null,
        cancel_reason: null,
        created_by: STAFF_CASHIER.staffId,
        created_at: '2026-12-25T08:06:00.000Z',
        seq: 3,
      },
    ])
    await db.device_settings.put({
      key: 'visit_totals_rebuild_pending',
      value: true,
    })

    // Ensure full-scan rebuild itself never calls bill_items.where('visit_id').anyOf(...)
    const origWhere = db.bill_items.where.bind(db.bill_items)
    let visitIdIndexCalls = 0
    let insideConcurrentSave = false
    db.bill_items.where = ((index: string) => {
      if (index === 'visit_id' && !insideConcurrentSave) {
        visitIdIndexCalls += 1
      }
      return origWhere(index)
    }) as typeof db.bill_items.where

    const rebuildPromise = backfillVisitTotalsIfPending(CODE, 1)

    // Save a payment right while the rebuild is in flight
    await db.payments.put({
      id: '99999999-0000-4000-8000-000000000401',
      clinic_id: CLINIC_ID,
      visit_id: v1,
      receipt_number: 'C1-00099',
      kind: 'payment',
      method: 'cash',
      amount: 2000,
      reference: null,
      corrects_payment_id: null,
      reason: null,
      taken_at: '2026-12-25T08:15:00.000Z',
      device_id: DEVICE_ID,
      closing_id: null,
      created_by: STAFF_CASHIER.staffId,
      created_at: '2026-12-25T08:15:00.000Z',
      seq: 0,
    })
    insideConcurrentSave = true
    await recomputeVisitTotalsInTx(db, [v1])
    insideConcurrentSave = false
    await rebuildPromise
    db.bill_items.where = origWhere

    // Full rebuild must scan bill_items in table order, not query visit_id per chunk
    expect(visitIdIndexCalls).toBe(1) // only the final dirty-visit catch-up for v1 (not per-chunk scanning)
    expect(await db.visit_totals.get(v1)).toMatchObject({
      total: 5000,
      paid: 2000,
      balance: 3000,
      status: 'part_paid',
      missing_prices: 0,
      last_activity_at: '2026-12-25T08:15:00.000Z',
    })
    expect(await db.visit_totals.get(v2)).toMatchObject({
      total: 0,
      paid: 0,
      balance: 0,
      status: 'paid',
      missing_prices: 1,
      last_activity_at: '2026-12-25T08:06:00.000Z',
    })
    expect(
      await db.device_settings.get('visit_totals_rebuild_pending'),
    ).toBeUndefined()
  })
})
