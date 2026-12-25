import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { computeLiveStockByBatch, computeLiveStockByProduct } from '@/db/stock'
import {
  computeBatchId,
  computeLeftToDispense,
  computeNotKnownBatchId,
  selectBatchesForOutflow,
} from '@/rules/stock'
import {
  recordDispenseOp,
  recordDispenseReturnOp,
  recordStockCountOp,
  recordStockGiveOp,
  recordStockReceiveOp,
  recordStockRemoveOp,
  recordStockTransferOp,
} from '@/sync/stockApply'

describe('Stage 5 local stock invariants', () => {
  it('computes live stock as stock_levels + pending movements across mixed stock ops', async () => {
    const code = 'stock-test-1'
    await deleteHospitalDb(code)
    const clinicId = '11111111-1111-4111-8111-111111111111'
    const productId = '22222222-2222-4222-8222-222222222222'
    const staffId = '33333333-3333-4333-8333-333333333333'
    const visitId = '44444444-4444-4444-8444-444444444444'
    const itemId = '55555555-5555-4555-8555-555555555555'
    const db = getHospitalDb(code)

    await db.clinics.put({
      id: clinicId,
      clinic_id: clinicId,
      code,
      name: 'Stock Test Clinic',
      short_name: 'STC',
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
      modules: [
        'cashier',
        'patients',
        'pharmacy',
        'inventory',
        'reports',
        'settings',
      ],
      payment_status: 'active',
      data_version: 1,
      last_seq: 1,
      brand_files_seq: 0,
      brand_files_version: 0,
      next_patient_seq: 1,
      next_visit_seq: 1,
      next_device_number: 1,
      created_by: null,
      created_at: '2026-12-20T08:00:00Z',
      seq: 1,
    })
    await db.local_staff_auth.put({
      staff_id: staffId,
      user_id: 'u-1',
      full_name: 'Test Store',
      username: 'store1',
      roles: ['storekeeper', 'pharmacist'],
      pin_hash: 'h',
      pin_salt: 's',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-20T08:00:00Z',
      last_password_auth_at: '2026-12-20T08:00:00Z',
      session_expired: false,
      session_storage_key: 'sb-test',
    })
    await db.visits.put({
      id: visitId,
      clinic_id: clinicId,
      patient_id: null,
      visit_number: 'V-0001',
      opened_at: '2026-12-20T08:00:00Z',
      is_walk_in: false,
      buyer_name: null,
      is_emergency: false,
      admitted_at: null,
      room_charge_rule: null,
      discharged_at: null,
      created_by: staffId,
      created_at: '2026-12-20T08:00:00Z',
      seq: 1,
    })
    await db.bill_items.put({
      id: itemId,
      clinic_id: clinicId,
      visit_id: visitId,
      kind: 'product',
      service_id: null,
      product_id: productId,
      name: 'Paracetamol 500 mg',
      unit_name: 'tablet',
      unit_size: 1,
      quantity: 20,
      unit_price: 25,
      amount: 500,
      given_at: null,
      takes_back_item_id: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      created_by: staffId,
      created_at: '2026-12-20T08:00:00Z',
      seq: 1,
    })

    const batchId = computeBatchId(
      clinicId,
      productId,
      'B100',
      '2028-06-30',
      false,
    )

    // 1. Receive 100 into store
    await recordStockReceiveOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        document_id: crypto.randomUUID(),
        supplier: 'Fako',
        supplier_invoice: 'INV-1',
        doc_date: '2026-12-20',
        note: null,
        lines: [
          {
            product_id: productId,
            batch_id: batchId,
            movement_id: crypto.randomUUID(),
            batch_number: 'B100',
            expiry_date: '2028-06-30',
            quantity: 100,
            unit_cost: 2000,
            cost_unit_name: 'Box of 100',
            cost_unit_size: 100,
          },
        ],
      },
    })

    // 2. Transfer 40 to pharmacy
    await recordStockTransferOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        document_id: crypto.randomUUID(),
        direction: 'to_pharmacy',
        doc_date: '2026-12-20',
        note: null,
        lines: [
          {
            product_id: productId,
            batch_id: batchId,
            out_movement_id: crypto.randomUUID(),
            in_movement_id: crypto.randomUUID(),
            quantity: 40,
            is_not_known: false,
          },
        ],
      },
    })

    // 3. Give 10 to ward (from store)
    await recordStockGiveOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        document_id: crypto.randomUUID(),
        department: 'ward',
        doc_date: '2026-12-20',
        note: null,
        lines: [
          {
            product_id: productId,
            batch_id: batchId,
            movement_id: crypto.randomUUID(),
            quantity: 10,
            is_not_known: false,
          },
        ],
      },
    })

    // 4. Remove 5 damaged from store
    await recordStockRemoveOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        document_id: crypto.randomUUID(),
        movement_id: crypto.randomUUID(),
        product_id: productId,
        batch_id: batchId,
        location: 'store',
        quantity: 5,
        reason: 'damaged',
        note: 'Wet box',
        doc_date: '2026-12-20',
      },
    })

    // 5. Dispense 20 from pharmacy
    await recordDispenseOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        visit_id: visitId,
        given_at: '2026-12-20T09:00:00Z',
        items: [],
        dispenses: [
          {
            id: crypto.randomUUID(),
            bill_item_id: itemId,
            quantity: 20,
            batches: [
              {
                batch_id: batchId,
                movement_id: crypto.randomUUID(),
                quantity: 20,
                is_not_known: false,
              },
            ],
          },
        ],
      },
    })

    // 6. Return 4 usable + 2 damaged
    await recordDispenseReturnOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        id: crypto.randomUUID(),
        visit_id: visitId,
        bill_item_id: itemId,
        quantity: 4,
        reason: 'Stopped',
        reusable: true,
        removed_document_id: null,
        batches: [
          {
            batch_id: batchId,
            movement_id: crypto.randomUUID(),
            quantity: 4,
            removed_movement_id: null,
          },
        ],
      },
    })
    await recordDispenseReturnOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        id: crypto.randomUUID(),
        visit_id: visitId,
        bill_item_id: itemId,
        quantity: 2,
        reason: 'Crushed',
        reusable: false,
        removed_document_id: crypto.randomUUID(),
        batches: [
          {
            batch_id: batchId,
            movement_id: crypto.randomUUID(),
            quantity: 2,
            removed_movement_id: crypto.randomUUID(),
          },
        ],
      },
    })

    // 7. Count pharmacy: 24 -> 22 (-2 diff)
    await recordStockCountOp({
      hospitalCode: code,
      clinicId,
      staffId,
      payload: {
        document_id: crypto.randomUUID(),
        location: 'pharmacy',
        doc_date: '2026-12-20',
        note: null,
        lines: [
          {
            product_id: productId,
            batch_id: batchId,
            movement_id: crypto.randomUUID(),
            expected_quantity: 24,
            counted_quantity: 22,
            batch_number: 'B100',
            expiry_date: '2028-06-30',
            is_not_known: false,
          },
        ],
      },
    })

    // Expected: store = 100 - 40 - 10 - 5 = 45; pharmacy = 40 - 20 + 4 + (2 - 2) - 2 = 22
    const byBatch = await computeLiveStockByBatch(db, [productId])
    const byProd = await computeLiveStockByProduct(db, [productId])
    expect(byBatch.get(batchId)).toEqual({ store: 45, pharmacy: 22 })
    expect(byProd.get(productId)).toEqual({ store: 45, pharmacy: 22 })

    // Verify sum of all stock_movements matches
    const allMovs = await db.stock_movements.toArray()
    const sumStore = allMovs
      .filter((m) => m.location === 'store')
      .reduce((s, m) => s + m.quantity, 0)
    const sumPharm = allMovs
      .filter((m) => m.location === 'pharmacy')
      .reduce((s, m) => s + m.quantity, 0)
    expect(sumStore).toBe(45)
    expect(sumPharm).toBe(22)

    // Verify drugs_to_give in visit_totals = 1 (left = 20 - (20 - 6) = 6 > 0)
    const vt = await db.visit_totals.get(visitId)
    expect(vt?.drugs_to_give).toBe(1)

    // Verify left-to-dispense helper matches
    const left = computeLeftToDispense({
      itemQuantity: 20,
      unitSize: 1,
      takenOffUnits: 0,
      dispensedSmallest: 20,
      returnedSmallest: 6,
    })
    expect(left.leftSmallest).toBe(6)
    expect(left.returnedNotTakenOffUnits).toBe(6)

    // Verify FEFO never picks expired and splits across two batches
    const sel = selectBatchesForOutflow(
      [
        {
          batch_id: 'exp',
          batch_number: 'E1',
          expiry_date: '2025-01-31',
          is_not_known: false,
          quantity: 50,
        },
        {
          batch_id: 'a',
          batch_number: 'A1',
          expiry_date: '2027-03-31',
          is_not_known: false,
          quantity: 5,
        },
        {
          batch_id: 'b',
          batch_number: 'B1',
          expiry_date: '2028-03-31',
          is_not_known: false,
          quantity: 10,
        },
      ],
      8,
      '2026-12-20',
      computeNotKnownBatchId(clinicId, productId),
    )
    expect(sel.skippedExpired).toBe(true)
    expect(sel.allocations.map((a) => [a.batch_id, a.quantity])).toEqual([
      ['a', 5],
      ['b', 3],
    ])
  })
})
