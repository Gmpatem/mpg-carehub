import { describe, expect, it } from 'vitest'
import {
  groupSubmittedShifts,
  pricedLineTotal,
  sumCountedCash,
} from '@/rules/officeReports'
import {
  actionsForComputer,
  computerOpenMoney,
  isComputerSyncStale,
} from '@/rules/computerActivity'
import { filteredOfficeStaff } from '@/rules/officeStaff'

const closing = {
  id: 'c1',
  closed_at: '2026-12-26T23:30:00Z',
  counted_cash: 185000,
  difference: 0,
  expected_by_method: { cash: 185000, mtn_momo: 43000 },
}
const receipt = {
  id: 'h1',
  closing_id: 'c1',
  amount_received: 185000,
  difference: 0,
  reason: null,
  received_by: 'receiver',
  received_at: '2026-12-27T10:00:00Z',
  corrects_handover_id: null,
  created_at: '2026-12-27T10:00:00Z',
  seq: 1,
}

describe('Treasurer operational reports', () => {
  it('groups by hospital closing date, independently of payment date', () => {
    const rows = groupSubmittedShifts(
      [closing],
      [{ closed_at: '2026-12-27T08:00:00Z' }],
      new Map(),
      {},
      'Africa/Douala',
    )
    expect(rows).toEqual([
      {
        id: '2026-12-27',
        dayKey: '2026-12-27',
        cashierCount: 1,
        pharmacyCount: 1,
        counted: 185000,
        received: 0,
        waiting: 1,
        hasDifference: false,
      },
    ])
    expect(
      groupSubmittedShifts([closing], [], new Map(), {}, 'UTC')[0]?.dayKey,
    ).toBe('2026-12-26')
  })
  it('uses the effective correction once and preserves the original receipt', () => {
    const correction = {
      ...receipt,
      id: 'h2',
      seq: 2,
      corrects_handover_id: 'h1',
      amount_received: 184500,
      difference: -500,
    }
    const history = [receipt, correction]
    const rows = groupSubmittedShifts(
      [closing],
      [],
      new Map([['c1', history]]),
      {},
      'UTC',
    )
    expect(rows[0]).toMatchObject({
      counted: 185000,
      received: 184500,
      waiting: 0,
      hasDifference: true,
    })
    expect(history[0]?.amount_received).toBe(185000)
  })
  it('never counts mobile money as physical cash or creates a cash handover for a no-cash shift', () => {
    const mobile = {
      ...closing,
      id: 'mobile',
      counted_cash: 0,
      expected_by_method: { mtn_momo: 50000 },
    }
    expect(sumCountedCash([closing, mobile])).toBe(185000)
    expect(
      groupSubmittedShifts([mobile], [], new Map(), {}, 'UTC')[0]?.waiting,
    ).toBe(0)
    expect(
      groupSubmittedShifts(
        [closing],
        [],
        new Map(),
        { cash_handover_enabled: false },
        'UTC',
      )[0]?.waiting,
    ).toBe(0)
    expect(
      groupSubmittedShifts(
        [closing],
        [],
        new Map(),
        { cash_handover_from: '2027-01-01' },
        'UTC',
      )[0]?.waiting,
    ).toBe(0)
  })
  it('retains pharmacy-only days and sorts newest first', () => {
    expect(
      groupSubmittedShifts(
        [],
        [
          { closed_at: '2026-12-27T08:00:00Z' },
          { closed_at: '2026-12-28T08:00:00Z' },
        ],
        new Map(),
        {},
        'UTC',
      ).map((row) => [row.dayKey, row.pharmacyCount, row.counted]),
    ).toEqual([
      ['2026-12-28', 1, 0],
      ['2026-12-27', 1, 0],
    ])
  })
  it('validates whole nonnegative prices without recording money', () => {
    expect(pricedLineTotal(2, 350)).toBe(700)
    expect(pricedLineTotal(2, 0)).toBe(0)
    for (const value of [-1, NaN, Infinity, 1.5, 100000000])
      expect(pricedLineTotal(2, value)).toBeNull()
    expect(pricedLineTotal(Number.MAX_SAFE_INTEGER, 2)).toBeNull()
  })
})

describe('Computer activity attribution', () => {
  it('uses only explicit device IDs, including for a person working at two computers', () => {
    const events = [
      { deviceId: 'one', at: '2026-12-27T09:00:00Z' },
      { deviceId: 'two', at: '2026-12-27T10:00:00Z' },
      { deviceId: null, at: '2026-12-27T11:00:00Z' },
      { deviceId: 'one', at: '2026-12-27T12:00:00Z' },
    ]
    expect(actionsForComputer(events, 'one')).toEqual([events[3], events[0]])
    expect(actionsForComputer(events, 'missing')).toEqual([])
    expect(events[0]?.at).toBe('2026-12-27T09:00:00Z')
  })
  it('shows stale and missing sync times without claiming presence', () => {
    const now = Date.parse('2026-12-27T12:00:00Z')
    expect(isComputerSyncStale('2026-12-27T11:45:00Z', now)).toBe(false)
    expect(isComputerSyncStale('2026-12-27T11:44:59Z', now)).toBe(true)
    expect(isComputerSyncStale(null, now)).toBe(true)
    expect(isComputerSyncStale('invalid', now)).toBe(true)
  })
  it('keeps open physical cash and other methods separate for each computer', () => {
    expect(
      computerOpenMoney(
        [
          { deviceId: 'one', expectedByMethod: { cash: 1000, mtn_momo: 2000 } },
          { deviceId: 'two', expectedByMethod: { cash: 9000 } },
          {
            deviceId: 'one',
            expectedByMethod: { cash: -100, orange_money: 3000 },
          },
        ],
        'one',
      ),
    ).toEqual({ cash: 900, other: 5000 })
  })
})

it('filters the staff directory without changing the complete authorization list', () => {
  const rows = [
    {
      full_name: 'Marie Tchoumi',
      username: 'marie.tchoumi',
      roles: ['cashier'],
    },
    { full_name: 'Alice Nfor', username: 'alice.nfor', roles: ['treasurer'] },
  ]
  expect(filteredOfficeStaff(rows, ' TCHOU ', 'cashier')).toEqual([rows[0]])
  expect(filteredOfficeStaff(rows, '', 'office')).toEqual([rows[1]])
  expect(filteredOfficeStaff(rows, 'alice', 'cashier')).toEqual([])
  expect(rows).toHaveLength(2)
})
