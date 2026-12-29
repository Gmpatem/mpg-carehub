import { describe, expect, it } from 'vitest'
import {
  comparePaymentsOrder,
  computeCashClosingPreview,
  computeChangeDue,
  computePaymentRefundEligibility,
  computeVisitSummaryRecord,
  defaultRefundAmount,
  formatReceiptNumber,
  formatVisitNumber,
  isVisitOpenForBilling,
  isWalkInSaleLocked,
  maxCorrectableAmount,
  compareReceivedCash,
  paymentRequestAge,
  planPayment,
} from '@/rules/cashier'

describe('cashier rules', () => {
  it('locks paid walk-in sales even after refunds or corrections, while patient bills stay editable', () => {
    const sale = { is_walk_in: true }
    const payment = { kind: 'payment', amount: 100 }
    expect(isWalkInSaleLocked(null, [])).toBe(false)
    expect(isWalkInSaleLocked(sale, [])).toBe(false)
    expect(isWalkInSaleLocked(sale, [{ kind: 'payment', amount: 0 }])).toBe(
      false,
    )
    expect(isWalkInSaleLocked(sale, [payment])).toBe(true)
    expect(
      isWalkInSaleLocked(sale, [payment, { kind: 'refund', amount: -100 }]),
    ).toBe(true)
    expect(
      isWalkInSaleLocked(sale, [payment, { kind: 'correction', amount: -100 }]),
    ).toBe(true)
    expect(isWalkInSaleLocked({ is_walk_in: false }, [payment])).toBe(false)
  })
  it('formats visit and receipt numbers as V-00001 and C1-00001', () => {
    expect(formatVisitNumber(1)).toBe('V-00001')
    expect(formatVisitNumber(1873)).toBe('V-01873')
    expect(formatReceiptNumber(1, 42)).toBe('C1-00042')
    expect(formatReceiptNumber(3, 7)).toBe('C3-00007')
  })

  it('computes visit summary totals including missing prices and latest activity', () => {
    const summary = computeVisitSummaryRecord(
      {
        id: 'v1',
        opened_at: '2026-12-25T08:00:00.000Z',
        created_at: '2026-12-25T08:00:00.000Z',
      },
      [
        {
          amount: 5000,
          unit_price: 5000,
          cancelled_at: null,
          created_at: '2026-12-25T08:05:00.000Z',
        },
        {
          amount: null,
          unit_price: null,
          cancelled_at: null,
          created_at: '2026-12-25T08:06:00.000Z',
        },
        {
          amount: 2000,
          unit_price: 2000,
          cancelled_at: '2026-12-25T08:10:00.000Z',
          created_at: '2026-12-25T08:04:00.000Z',
        },
      ],
      [
        {
          amount: 3000,
          created_at: '2026-12-25T08:08:00.000Z',
        },
      ],
    )

    expect(summary).toEqual({
      visit_id: 'v1',
      total: 5000,
      paid: 3000,
      balance: 2000,
      status: 'part_paid',
      missing_prices: 1,
      drugs_to_give: 0,
      last_activity_at: '2026-12-25T08:10:00.000Z',
    })
  })

  it('computes refund remaining, default refund amount, and correction eligibility', () => {
    const p1 = {
      id: 'p1',
      kind: 'payment',
      amount: 5000,
      corrects_payment_id: null,
    }
    const r1 = {
      id: 'r1',
      kind: 'refund',
      amount: -2000,
      corrects_payment_id: 'p1',
    }
    const fullEligibility = computePaymentRefundEligibility(p1, [p1])
    expect(fullEligibility.canRefund).toBe(true)
    expect(fullEligibility.canCorrect).toBe(true)
    expect(fullEligibility.remainingRefundable).toBe(5000)

    const partialEligibility = computePaymentRefundEligibility(p1, [p1, r1])
    expect(partialEligibility.canRefund).toBe(true)
    expect(partialEligibility.canCorrect).toBe(false)
    expect(partialEligibility.alreadyRefunded).toBe(2000)
    expect(partialEligibility.remainingRefundable).toBe(3000)
    expect(defaultRefundAmount(3000, -1500)).toBe(1500)
    expect(defaultRefundAmount(3000, -4500)).toBe(3000)
    expect(defaultRefundAmount(3000, 1000)).toBe(3000)

    const c1 = {
      id: 'c1',
      kind: 'correction',
      amount: -5000,
      corrects_payment_id: 'p1',
    }
    const correctedEligibility = computePaymentRefundEligibility(p1, [p1, c1])
    expect(correctedEligibility.canRefund).toBe(false)
    expect(correctedEligibility.canCorrect).toBe(false)
    expect(correctedEligibility.remainingRefundable).toBe(0)
  })

  it('computes change due for cash payments', () => {
    expect(computeChangeDue(3500, 5000)).toBe(1500)
    expect(computeChangeDue(5000, 5000)).toBe(0)
    expect(computeChangeDue(5000, 2000)).toBe(-3000)
  })

  it('attributes open payments, refunds, unclosed corrections, and closed-day corrections correctly', () => {
    const payments = [
      // Closed yesterday by staff-1 on dev-1
      {
        id: 'closed-1',
        kind: 'payment' as const,
        method: 'cash',
        amount: 5000,
        corrects_payment_id: null,
        closing_id: 'close-yesterday',
        created_by: 'staff-1',
        device_id: 'dev-1',
      },
      // Correction of closed-1 made today by staff-2 on dev-1 -> corrections_by_method for staff-2 on dev-1
      {
        id: 'corr-of-closed-neg',
        kind: 'correction' as const,
        method: 'cash',
        amount: -5000,
        corrects_payment_id: 'closed-1',
        closing_id: null,
        created_by: 'staff-2',
        device_id: 'dev-1',
      },
      {
        id: 'corr-of-closed-pos',
        kind: 'payment' as const,
        method: 'mtn_momo',
        amount: 5000,
        corrects_payment_id: 'closed-1',
        closing_id: null,
        created_by: 'staff-2',
        device_id: 'dev-1',
      },
      // Open payment by staff-1 on dev-1, corrected by staff-2 on dev-1 before closing -> belongs to staff-1 dev-1 expected
      {
        id: 'open-1',
        kind: 'payment' as const,
        method: 'cash',
        amount: 4000,
        corrects_payment_id: null,
        closing_id: null,
        created_by: 'staff-1',
        device_id: 'dev-1',
      },
      {
        id: 'corr-of-open-neg',
        kind: 'correction' as const,
        method: 'cash',
        amount: -4000,
        corrects_payment_id: 'open-1',
        closing_id: null,
        created_by: 'staff-2',
        device_id: 'dev-1',
      },
      {
        id: 'corr-of-open-pos',
        kind: 'payment' as const,
        method: 'cash',
        amount: 3000,
        corrects_payment_id: 'open-1',
        closing_id: null,
        created_by: 'staff-2',
        device_id: 'dev-1',
      },
      // Refund by staff-2 on dev-2 (another computer!)
      {
        id: 'refund-other-dev',
        kind: 'refund' as const,
        method: 'cash',
        amount: -1000,
        corrects_payment_id: 'closed-1',
        closing_id: null,
        created_by: 'staff-2',
        device_id: 'dev-2',
      },
    ]

    const previewStaff1 = computeCashClosingPreview(
      payments,
      'staff-1',
      'dev-1',
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(previewStaff1.paymentIdsToClose).toEqual([
      'open-1',
      'corr-of-open-neg',
      'corr-of-open-pos',
    ])
    expect(previewStaff1.expectedCash).toBe(3000)
    expect(previewStaff1.hasCorrections).toBe(false)

    const previewStaff2 = computeCashClosingPreview(
      payments,
      'staff-2',
      'dev-1',
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(previewStaff2.paymentIdsToClose).toEqual([
      'corr-of-closed-neg',
      'corr-of-closed-pos',
    ])
    expect(previewStaff2.expectedCash).toBe(0)
    expect(previewStaff2.correctionsByMethod).toEqual({
      cash: -5000,
      mtn_momo: 5000,
    })
    expect(previewStaff2.otherDeviceIdsWithOpenPayments).toEqual(['dev-2'])
  })

  it('Point 3: only a visit opened today in hospital timezone or currently admitted counts as open', () => {
    const tz = 'Africa/Douala' // UTC+1
    const now = new Date('2026-12-25T10:00:00.000Z') // 2026-12-25 11:00 in Douala

    // Outpatient opened today in Douala -> open
    expect(
      isVisitOpenForBilling(
        {
          opened_at: '2026-12-24T23:30:00.000Z', // 2026-12-25 00:30 in Douala
          admitted_at: null,
          discharged_at: null,
        },
        now,
        tz,
      ),
    ).toBe(true)

    // Outpatient opened on 3 November with no discharged_at -> NOT open
    expect(
      isVisitOpenForBilling(
        {
          opened_at: '2026-11-03T09:00:00.000Z',
          admitted_at: null,
          discharged_at: null,
        },
        now,
        tz,
      ),
    ).toBe(false)

    // Outpatient opened yesterday in Douala (2026-12-24 23:30) -> NOT open
    expect(
      isVisitOpenForBilling(
        {
          opened_at: '2026-12-24T22:30:00.000Z',
          admitted_at: null,
          discharged_at: null,
        },
        now,
        tz,
      ),
    ).toBe(false)

    // Admitted earlier and NOT discharged -> open
    expect(
      isVisitOpenForBilling(
        {
          opened_at: '2026-12-20T09:00:00.000Z',
          admitted_at: '2026-12-20T10:00:00.000Z',
          discharged_at: null,
        },
        now,
        tz,
      ),
    ).toBe(true)

    // Admitted and discharged (even today) -> NOT open
    expect(
      isVisitOpenForBilling(
        {
          opened_at: '2026-12-20T09:00:00.000Z',
          admitted_at: '2026-12-20T10:00:00.000Z',
          discharged_at: '2026-12-25T08:00:00.000Z',
        },
        now,
        tz,
      ),
    ).toBe(false)
  })

  it('last-round 2h: provider-confirmed payments allow Refund but never Correct', () => {
    const pay = {
      id: 'pm-1',
      kind: 'payment',
      amount: 5000,
      corrects_payment_id: null,
      provider: 'test',
      payment_request_id: 'req-1',
    }
    const elig = computePaymentRefundEligibility(pay, [pay])
    expect(elig.canRefund).toBe(true)
    expect(elig.canCorrect).toBe(false)
    expect(elig.remainingRefundable).toBe(5000)
  })

  it('Point 7: open corrections net cleanly instead of showing as Received + Refunds on Close the day', () => {
    // 5,000 cash corrected to 500 cash -> Received 500, Refunds 0, Expected 500
    const case500 = computeCashClosingPreview(
      [
        {
          id: 'p1',
          kind: 'payment',
          method: 'cash',
          amount: 5000,
          corrects_payment_id: null,
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
        {
          id: 'c1',
          kind: 'correction',
          method: 'cash',
          amount: -5000,
          corrects_payment_id: 'p1',
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
        {
          id: 'r1',
          kind: 'payment',
          method: 'cash',
          amount: 500,
          corrects_payment_id: 'p1',
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
      ],
      's1',
      'd1',
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(case500.expectedRows.find((r) => r.method === 'cash')).toEqual({
      method: 'cash',
      received: 500,
      refunds: 0,
      expected: 500,
      paymentCount: 2,
      refundCount: 0,
    })

    // 5,000 cash corrected to 5,000 MTN MoMo -> Cash 0/0/0, MTN MoMo 5000/0/5000
    const caseMomo = computeCashClosingPreview(
      [
        {
          id: 'p2',
          kind: 'payment',
          method: 'cash',
          amount: 5000,
          corrects_payment_id: null,
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
        {
          id: 'c2',
          kind: 'correction',
          method: 'cash',
          amount: -5000,
          corrects_payment_id: 'p2',
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
        {
          id: 'r2',
          kind: 'payment',
          method: 'mtn_momo',
          amount: 5000,
          corrects_payment_id: 'p2',
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
      ],
      's1',
      'd1',
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(caseMomo.expectedRows.find((r) => r.method === 'cash')).toEqual({
      method: 'cash',
      received: 0,
      refunds: 0,
      expected: 0,
      paymentCount: 1,
      refundCount: 0,
    })
    expect(caseMomo.expectedRows.find((r) => r.method === 'mtn_momo')).toEqual({
      method: 'mtn_momo',
      received: 5000,
      refunds: 0,
      expected: 5000,
      paymentCount: 1,
      refundCount: 0,
    })

    // Genuine refund of 1,000 cash against 5,000 MTN MoMo -> MTN 5000/0/5000, Cash 0/1000/-1000
    const caseRefundMethod = computeCashClosingPreview(
      [
        {
          id: 'p3',
          kind: 'payment',
          method: 'mtn_momo',
          amount: 5000,
          corrects_payment_id: null,
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
        {
          id: 'rf3',
          kind: 'refund',
          method: 'cash',
          amount: -1000,
          corrects_payment_id: 'p3',
          closing_id: null,
          created_by: 's1',
          device_id: 'd1',
        },
      ],
      's1',
      'd1',
      ['cash', 'mtn_momo', 'orange_money'],
    )
    expect(
      caseRefundMethod.expectedRows.find((r) => r.method === 'mtn_momo'),
    ).toEqual({
      method: 'mtn_momo',
      received: 5000,
      refunds: 0,
      expected: 5000,
      paymentCount: 1,
      refundCount: 0,
    })
    expect(
      caseRefundMethod.expectedRows.find((r) => r.method === 'cash'),
    ).toEqual({
      method: 'cash',
      received: 0,
      refunds: 1000,
      expected: -1000,
      paymentCount: 0,
      refundCount: 1,
    })
  })

  it('PR5-followup Point 1: orders payments by created_at, placing the take-back before its replacement', () => {
    const orig = {
      id: 'zzzz-orig',
      created_at: '2026-12-25T10:00:00.000Z',
      kind: 'payment',
      corrects_payment_id: null,
      receipt_number: 'C1-00001',
    }
    const reversal = {
      id: 'zzzz-reversal',
      created_at: '2026-12-25T10:05:00.000Z',
      kind: 'correction',
      corrects_payment_id: 'zzzz-orig',
      receipt_number: 'C1-00003',
    }
    const replacement = {
      id: 'aaaa-replacement',
      created_at: '2026-12-25T10:05:00.000Z',
      kind: 'payment',
      corrects_payment_id: 'zzzz-orig',
      receipt_number: 'C1-00002',
    }

    const sorted1 = [replacement, orig, reversal].sort(comparePaymentsOrder)
    const sorted2 = [reversal, replacement, orig].sort(comparePaymentsOrder)
    expect(sorted1.map((p) => p.id)).toEqual([
      'zzzz-orig',
      'zzzz-reversal',
      'aaaa-replacement',
    ])
    expect(sorted2.map((p) => p.id)).toEqual([
      'zzzz-orig',
      'zzzz-reversal',
      'aaaa-replacement',
    ])
  })

  it('PR5-followup Point 2: caps corrected payment amount at old amount plus remaining balance (or old amount when bill has credit)', () => {
    // Bill 6,500, paid 3,000, balance 3,500 -> max 6,500
    expect(maxCorrectableAmount(3000, 3500)).toBe(6500)
    // Bill 5,000, paid 3,000, balance 2,000 -> max 5,000
    expect(maxCorrectableAmount(3000, 2000)).toBe(5000)
    // Bill 5,000, paid 5,000, balance 0 -> max 5,000
    expect(maxCorrectableAmount(5000, 0)).toBe(5000)
    // Bill 5,000, paid 6,000, balance -1,000 (credit) -> max old amount (3,000)
    expect(maxCorrectableAmount(3000, -1000)).toBe(3000)
  })
})

describe('compareReceivedCash', () => {
  it('asks for a reason only when the cash differs or is corrected', () => {
    const base = { countedCash: 10_000, isCorrection: false }
    expect(compareReceivedCash({ ...base, received: null })).toEqual({
      difference: null,
      needsReason: false,
    })
    expect(compareReceivedCash({ ...base, received: 10_000 })).toEqual({
      difference: 0,
      needsReason: false,
    })
    expect(compareReceivedCash({ ...base, received: 9_500 })).toEqual({
      difference: -500,
      needsReason: true,
    })
    expect(
      compareReceivedCash({
        countedCash: 10_000,
        received: 10_000,
        isCorrection: true,
      }).needsReason,
    ).toBe(true)
  })
})

describe('planPayment', () => {
  const base = {
    balance: 10_000,
    typedAmount: null,
    cashReceived: null,
    mayPayAhead: false,
  }

  it('pays the whole balance unless another amount is typed', () => {
    expect(planPayment(base)).toEqual({
      amount: 10_000,
      problem: null,
      change: null,
      balanceAfter: 0,
    })
    expect(
      planPayment({ ...base, typedAmount: 4_000, cashReceived: 5_000 }),
    ).toEqual({
      amount: 4_000,
      problem: null,
      change: 1_000,
      balanceAfter: 6_000,
    })
  })

  it('shows what is still short', () => {
    expect(planPayment({ ...base, cashReceived: 8_000 }).change).toBe(-2_000)
  })

  it('refuses nothing, and more than the balance', () => {
    expect(planPayment({ ...base, typedAmount: 0 }).problem).toBe('no_amount')
    expect(planPayment({ ...base, balance: 0 }).problem).toBe('no_amount')
    expect(planPayment({ ...base, typedAmount: 10_001 }).problem).toBe(
      'above_balance',
    )
  })

  it('lets an admitted patient pay ahead', () => {
    const plan = planPayment({
      ...base,
      typedAmount: 15_000,
      mayPayAhead: true,
    })
    expect(plan.problem).toBeNull()
    expect(plan.balanceAfter).toBe(-5_000)
  })
})

describe('paymentRequestAge', () => {
  const asked = '2026-12-26T10:00:00.000Z'
  const after = (minutes: number) =>
    paymentRequestAge(asked, new Date(Date.parse(asked) + minutes * 60_000))

  it('asks to wait 5 minutes and allows another request after 10', () => {
    expect(after(4)).toEqual({ justSent: true, mayReplace: false })
    expect(after(6)).toEqual({ justSent: false, mayReplace: false })
    expect(after(10)).toEqual({ justSent: false, mayReplace: true })
  })
})
