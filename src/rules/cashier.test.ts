import { describe, expect, it } from 'vitest'
import {
  computeCashClosingPreview,
  computeChangeDue,
  computePaymentRefundEligibility,
  computeVisitSummaryRecord,
  defaultRefundAmount,
  formatReceiptNumber,
  formatVisitNumber,
} from '@/rules/cashier'

describe('cashier rules', () => {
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
})
