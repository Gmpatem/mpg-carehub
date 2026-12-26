import { describe, expect, it } from 'vitest'
import {
  closedShiftRows,
  computeCashClosingPreview,
  shiftTotals,
  type ClosingCandidatePayment,
} from '@/rules/cashier'

const METHODS = ['cash', 'mtn_momo'] as const

function pay(
  id: string,
  over: Partial<ClosingCandidatePayment>,
): ClosingCandidatePayment {
  return {
    id,
    created_by: 'ann',
    device_id: 'c1',
    closing_id: null,
    method: 'cash',
    kind: 'payment',
    amount: 1000,
    corrects_payment_id: null,
    created_at: `2026-12-26T08:0${id.length}:00.000Z`,
    ...over,
  } as ClosingCandidatePayment
}

describe('totals of a closed shift', () => {
  it('shows the same rows as on the day of closing', () => {
    const old = pay('old', { closing_id: 'before', amount: 700 })
    const shift = [
      pay('a', { amount: 5000 }),
      pay('b', { method: 'mtn_momo', amount: 2000 }),
      pay('c', { kind: 'refund', amount: -500, corrects_payment_id: 'a' }),
      // One zero too many, put right in the same shift.
      pay('d', { amount: 30000 }),
      pay('e', {
        kind: 'correction',
        amount: -27000,
        corrects_payment_id: 'd',
      }),
      // Puts an older shift right: not part of this one.
      pay('f', {
        kind: 'correction',
        amount: -200,
        corrects_payment_id: 'old',
      }),
    ]
    const preview = computeCashClosingPreview(
      [old, ...shift],
      'ann',
      'c1',
      METHODS,
    )
    const rows = closedShiftRows(preview.expectedByMethod, shift, METHODS)
    expect(rows).toEqual(preview.expectedRows)
    expect(rows[0]).toEqual({
      method: 'cash',
      received: 8000,
      refunds: 500,
      expected: 7500,
      paymentCount: 2,
      refundCount: 1,
    })
    expect(shiftTotals(rows)).toEqual({
      paymentCount: 3,
      received: 10000,
      refundCount: 1,
      refunds: 500,
      net: 9500,
    })
  })

  it('keeps the saved sum when the payments are not complete', () => {
    expect(closedShiftRows({ cash: 4000 }, [], METHODS)).toEqual([
      { method: 'cash', received: 4000, refunds: 0, expected: 4000 },
      {
        method: 'mtn_momo',
        received: 0,
        refunds: 0,
        expected: 0,
        paymentCount: 0,
        refundCount: 0,
      },
    ])
  })
})
