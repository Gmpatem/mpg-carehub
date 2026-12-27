import { describe, expect, it } from 'vitest'
import { treasurerPendingCash } from '@/rules/treasurerHome'

const closings = [
  { cashier_id: 'cashier', counted_cash: 96000 },
  { cashier_id: 'me', counted_cash: 185000 },
]
const accountant = { id: 'accountant', active: true, roles: ['accountant'] }

describe('Treasurer dashboard pending physical cash', () => {
  it('uses counted cash and excludes own closings', () => {
    expect(
      treasurerPendingCash(
        closings,
        'me',
        ['treasurer', 'cashier'],
        'both',
        [],
      ),
    ).toEqual({ count: 1, amount: 96000 })
  })
  it('does not offer cash assigned to an active accountant', () => {
    expect(
      treasurerPendingCash(closings, 'me', ['treasurer'], 'accountant', [
        accountant,
      ]),
    ).toEqual({ count: 0, amount: 0 })
  })
  it('honours fallback when the chosen receiver is unavailable or is the cashier', () => {
    expect(
      treasurerPendingCash(closings, 'me', ['treasurer'], 'accountant', [
        { ...accountant, active: false },
      ]),
    ).toEqual({ count: 1, amount: 96000 })
    expect(
      treasurerPendingCash(
        [{ cashier_id: 'accountant', counted_cash: 700 }],
        'me',
        ['treasurer'],
        'accountant',
        [accountant],
      ),
    ).toEqual({ count: 1, amount: 700 })
  })
  it('never gives a viewer receive authority', () => {
    expect(
      treasurerPendingCash(closings, 'me', ['viewer'], 'both', []),
    ).toEqual({ count: 0, amount: 0 })
  })
})
