import {
  stockReportMovementValue,
  stockReportCountQuantities,
} from '@/rules/reports'
import { describe, expect, it } from 'vitest'
import {
  computeDayMoneyReport,
  computeDebtsReport,
  computeMonthMoneyReport,
  computeNotClosedYetRows,
  computeStockReportSummary,
  dateKeyFromIso,
  type ReportBillItemInput,
  type ReportPaymentInput,
} from '@/rules/reports'

describe('Stage 7 report rules', () => {
  it('assigns days in Africa/Douala (UTC+1) and matches month total to sum of days across month end', () => {
    const tz = 'Africa/Douala'
    // 2026-11-30T23:30:00Z is 2026-12-01 00:30 in Africa/Douala (UTC+1)
    expect(dateKeyFromIso('2026-11-30T23:30:00.000Z', tz)).toBe('2026-12-01')
    expect(dateKeyFromIso('2026-11-30T23:30:00.000Z', 'UTC')).toBe('2026-11-30')

    const serviceCat = new Map([
      ['svc-consult', 'consultation'],
      ['svc-lab', 'lab'],
    ])
    const discharged = new Map<string, string | null>([
      ['v-1', null],
      ['v-2', '2026-12-02T10:00:00.000Z'],
    ])

    const items: ReportBillItemInput[] = [
      // Late item added on Dec 5 for care given Nov 30 at 23:30Z (= Dec 1 Douala)
      {
        id: 'i-1',
        visit_id: 'v-1',
        kind: 'service',
        service_id: 'svc-consult',
        product_id: null,
        amount: 2000,
        given_at: '2026-11-30T23:30:00.000Z',
        cancelled_at: null,
        created_at: '2026-12-05T08:00:00.000Z',
      },
      // Cancelled item excluded
      {
        id: 'i-2',
        visit_id: 'v-1',
        kind: 'service',
        service_id: 'svc-lab',
        product_id: null,
        amount: 5000,
        given_at: '2026-12-01T09:00:00.000Z',
        cancelled_at: '2026-12-01T10:00:00.000Z',
        created_at: '2026-12-01T09:00:00.000Z',
      },
      // Product item on Dec 1 + minus line typed on Dec 4 -> counts on Dec 1
      {
        id: 'i-3',
        visit_id: 'v-1',
        kind: 'product',
        service_id: null,
        product_id: 'p-1',
        amount: 3000,
        given_at: '2026-12-01T11:00:00.000Z',
        cancelled_at: null,
        created_at: '2026-12-01T11:00:00.000Z',
      },
      {
        id: 'i-4',
        visit_id: 'v-1',
        kind: 'product',
        service_id: null,
        product_id: 'p-1',
        amount: -1000,
        given_at: '2026-12-04T09:00:00.000Z',
        takes_back_item_id: 'i-3',
        cancelled_at: null,
        created_at: '2026-12-04T09:00:00.000Z',
      },
      // Room charge counts on discharge day (Dec 2)
      {
        id: 'i-5',
        visit_id: 'v-2',
        kind: 'room',
        service_id: null,
        product_id: null,
        amount: 10000,
        given_at: '2026-11-30T08:00:00.000Z',
        cancelled_at: null,
        created_at: '2026-12-02T10:00:00.000Z',
      },
    ]

    const payments: ReportPaymentInput[] = [
      // Backdated paper payment on Nov 30 (still in Nov in Douala)
      {
        id: 'pay-nov',
        visit_id: 'v-1',
        receipt_number: 'C1-1',
        kind: 'payment',
        method: 'cash',
        amount: 4000,
        corrects_payment_id: null,
        reason: null,
        taken_at: '2026-11-30T15:00:00.000Z',
        created_by: 'cashier-a',
        created_at: '2026-12-03T10:00:00.000Z',
      },
      // Correction made by cashier-b on Dec 5, with taken_at of original payment (Nov 30)
      {
        id: 'pay-corr-minus',
        visit_id: 'v-1',
        receipt_number: 'C2-1',
        kind: 'correction',
        method: 'cash',
        amount: -4000,
        corrects_payment_id: 'pay-nov',
        reason: 'Wrong amount',
        taken_at: '2026-11-30T15:00:00.000Z',
        created_by: 'cashier-b',
        created_at: '2026-12-05T10:00:00.000Z',
      },
      {
        id: 'pay-corr-new',
        visit_id: 'v-1',
        receipt_number: 'C2-2',
        kind: 'correction',
        method: 'mtn_momo',
        amount: 1500,
        corrects_payment_id: 'pay-nov',
        reason: 'Wrong amount',
        taken_at: '2026-11-30T15:00:00.000Z',
        created_by: 'cashier-b',
        created_at: '2026-12-05T10:00:00.000Z',
      },
      // Dec 1 payment + Dec 2 refund
      {
        id: 'pay-dec1',
        visit_id: 'v-1',
        receipt_number: 'C1-2',
        kind: 'payment',
        method: 'cash',
        amount: 3000,
        corrects_payment_id: null,
        reason: null,
        taken_at: '2026-12-01T12:00:00.000Z',
        created_by: 'cashier-a',
        created_at: '2026-12-01T12:00:00.000Z',
      },
      {
        id: 'pay-ref-dec2',
        visit_id: 'v-1',
        receipt_number: 'C1-3',
        kind: 'refund',
        method: 'cash',
        amount: -1000,
        corrects_payment_id: 'pay-dec1',
        reason: 'Returned drug',
        taken_at: '2026-12-02T14:00:00.000Z',
        created_by: 'cashier-a',
        created_at: '2026-12-02T14:00:00.000Z',
      },
    ]

    const novDay30 = computeDayMoneyReport({
      dayKey: '2026-11-30',
      billItems: items,
      payments,
      serviceCategoryById: serviceCat,
      visitDischargedAtById: discharged,
      timeZone: tz,
    })
    // Original 4000 - 4000 + 1500 = 1500, attributed to cashier-a!
    expect(novDay30.received).toBe(1500)
    expect(novDay30.byCashier).toHaveLength(1)
    expect(novDay30.byCashier[0]?.staffId).toBe('cashier-a')
    expect(novDay30.byCashier[0]?.byMethod.mtn_momo).toBe(1500)

    const decMonth = computeMonthMoneyReport({
      monthKey: '2026-12',
      billItems: items,
      payments,
      serviceCategoryById: serviceCat,
      visitDischargedAtById: discharged,
      timeZone: tz,
    })
    const sumBilled = decMonth.days.reduce((s, d) => s + d.billed, 0)
    const sumReceived = decMonth.days.reduce((s, d) => s + d.received, 0)
    const sumRefunds = decMonth.days.reduce((s, d) => s + d.refunds, 0)
    expect(decMonth.billed).toBe(sumBilled)
    expect(decMonth.received).toBe(sumReceived)
    expect(decMonth.refunds).toBe(sumRefunds)
    expect(decMonth.receivedLessRefunds).toBe(sumReceived - sumRefunds)
    // Dec 1 billed: 2000 (consult) + 3000 (drug) - 1000 (minus line) = 4000
    // Dec 2 billed: 10000 (room)
    expect(decMonth.billed).toBe(14000)
    expect(decMonth.received).toBe(3000)
    expect(decMonth.refunds).toBe(1000)
    expect(decMonth.receivedLessRefunds).toBe(2000)
  })

  it('computes debts without letting credit on one visit cancel another visit debt', () => {
    const summary = computeDebtsReport({
      todayDateKey: '2026-12-25',
      timeZone: 'Africa/Douala',
      visits: [
        {
          visit_id: 'v-old',
          visit_number: 'V-0001',
          patient_id: 'p-1',
          buyer_name: null,
          opened_at: '2026-11-10T09:00:00.000Z',
          is_admitted: false,
          total: 8000,
          room_so_far: 0,
          paid: 3000,
        },
        {
          visit_id: 'v-credit',
          visit_number: 'V-0002',
          patient_id: 'p-1',
          buyer_name: null,
          opened_at: '2026-12-20T09:00:00.000Z',
          is_admitted: false,
          total: 2000,
          room_so_far: 0,
          paid: 5000, // -3000 credit must NOT lower v-old debt
        },
        {
          visit_id: 'v-adm',
          visit_number: 'V-0003',
          patient_id: 'p-2',
          buyer_name: null,
          opened_at: '2026-12-23T09:00:00.000Z',
          is_admitted: true,
          total: 5000,
          room_so_far: 10000,
          paid: 5000,
        },
      ],
    })
    expect(summary.totalOwed).toBe(15000)
    expect(summary.patientCount).toBe(2)
    expect(summary.olderThan30DaysAmount).toBe(5000)
    expect(summary.admittedCount).toBe(1)
    expect(summary.admittedOwed).toBe(10000)
    expect(summary.debtors[0]?.patient_id).toBe('p-2')
    expect(summary.debtors[1]?.ageDays).toBe(45)
  })

  it('reuses closing ownership rule for not closed yet', () => {
    const rows = computeNotClosedYetRows(
      [
        {
          id: 'p-1',
          kind: 'payment',
          method: 'cash',
          amount: 5000,
          corrects_payment_id: null,
          closing_id: null,
          created_by: 'cashier-1',
          device_id: 'dev-1',
          taken_at: '2026-12-25T08:00:00.000Z',
        },
        // Correction by cashier-2 on dev-2 follows unclosed parent -> cashier-1 on dev-1
        {
          id: 'p-2',
          kind: 'correction',
          method: 'cash',
          amount: -5000,
          corrects_payment_id: 'p-1',
          closing_id: null,
          created_by: 'cashier-2',
          device_id: 'dev-2',
          taken_at: '2026-12-25T08:00:00.000Z',
        },
        {
          id: 'p-3',
          kind: 'correction',
          method: 'mtn_momo',
          amount: 2000,
          corrects_payment_id: 'p-1',
          closing_id: null,
          created_by: 'cashier-2',
          device_id: 'dev-2',
          taken_at: '2026-12-25T08:00:00.000Z',
        },
      ],
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.staffId).toBe('cashier-1')
    expect(rows[0]?.deviceId).toBe('dev-1')
    expect(rows[0]?.expectedCash).toBe(0)
    expect(rows[0]?.expectedByMethod.mtn_momo).toBe(2000)
  })

  it('rounds stock value once at the end and counts unknown cost batches separately', () => {
    const summary = computeStockReportSummary({
      todayIsoDate: '2026-12-25',
      products: [
        {
          id: 'prod-1',
          name: 'Paracetamol',
          strength: '500 mg',
          smallest_unit_name: 'tablet',
          low_stock_level: 10,
          active: true,
        },
      ],
      batches: [
        {
          id: 'b-1',
          product_id: 'prod-1',
          expiry_date: '2027-06-30',
          unit_cost: 100,
          cost_unit_size: 3, // 33.333... each
        },
        {
          id: 'b-2',
          product_id: 'prod-1',
          expiry_date: '2027-06-30',
          unit_cost: null,
          cost_unit_size: null,
        },
      ],
      levels: [
        {
          product_id: 'prod-1',
          batch_id: 'b-1',
          location: 'store',
          quantity: 1,
        },
        {
          product_id: 'prod-1',
          batch_id: 'b-1',
          location: 'pharmacy',
          quantity: 2,
        },
        {
          product_id: 'prod-1',
          batch_id: 'b-2',
          location: 'store',
          quantity: 5,
        },
      ],
      countMovements: [],
      removedMovements: [],
    })
    // (1*100/3) + (2*100/3) = 100 exactly (NOT 33 + 67 or 33 + 66)
    expect(summary.stockValue).toBe(100)
    expect(summary.unknownCostCount).toBe(1)
  })
})

describe('stock report movement estimate', () => {
  it('uses recorded pack cost before the selling price and rounds once', () => {
    expect(
      stockReportMovementValue(-3, { unit_cost: 100, cost_unit_size: 6 }, 30),
    ).toEqual({ value: 50, atSellingPrice: false })
  })
  it('distinguishes a selling-price estimate, a zero cost, and an unknown cost', () => {
    expect(stockReportMovementValue(-2, undefined, 75)).toEqual({
      value: 150,
      atSellingPrice: true,
    })
    expect(
      stockReportMovementValue(2, { unit_cost: 0, cost_unit_size: 1 }, 75),
    ).toEqual({ value: 0, atSellingPrice: false })
    expect(stockReportMovementValue(2, { unit_cost: null }, null)).toEqual({
      value: null,
      atSellingPrice: false,
    })
  })
})

it('groups count quantities only for the requested document and product', () => {
  const line = {
    document_id: 'count1',
    product_id: 'p1',
    expected_quantity: 12,
    counted_quantity: 10,
  }
  expect(
    stockReportCountQuantities(
      [
        line,
        { ...line, expected_quantity: 8, counted_quantity: 9 },
        { ...line, product_id: 'p2', expected_quantity: 100 },
      ],
      'count1',
      'p1',
    ),
  ).toEqual({ expected: 20, counted: 19 })
  expect(stockReportCountQuantities([line], 'other', 'p1')).toBeNull()
})
