import { describe, expect, it } from 'vitest'
import {
  batchState,
  countSummary,
  deliveryPackSize,
  earlierBatch,
  movementLines,
  splitIntoPacks,
  storeStates,
  storeStatus,
  totalOf,
  typedLater,
  type MovementInput,
} from '@/rules/stockDesk'

describe('storeStates', () => {
  it('is out of stock with nothing in the store, also when the pharmacy has some', () => {
    const states = storeStates({ storeQty: 0, warnings: ['low'] })
    expect(states).toEqual(['out_of_stock'])
    expect(storeStatus(states)).toBe('out_of_stock')
  })

  it('is not out of stock while only the pharmacy is empty', () => {
    expect(storeStates({ storeQty: 5, warnings: [] })).toEqual([])
    expect(storeStatus([])).toBe('in_stock')
  })

  it('shows expired before everything else', () => {
    const states = storeStates({
      storeQty: 0,
      warnings: ['expiring', 'expired'],
    })
    expect(storeStatus(states)).toBe('expired')
  })
})

describe('deliveryPackSize', () => {
  it('uses the pack only when every figure is a whole number of packs', () => {
    expect(deliveryPackSize([1200, 1100], 100)).toBe(100)
    expect(deliveryPackSize([1200, 1150], 100)).toBe(1)
    expect(deliveryPackSize([1200], null)).toBe(1)
  })
})

describe('movementLines', () => {
  const move = (id: string, patch: Partial<MovementInput>): MovementInput => ({
    id,
    kind: 'transfer',
    location: 'store',
    quantity: 0,
    created_at: '2026-12-27T08:00:00Z',
    created_by: 'keeper',
    document_id: null,
    ...patch,
  })
  const movements = [
    move('d', { kind: 'dispense', location: 'pharmacy', quantity: -20 }),
    move('in', { document_id: 't1', location: 'pharmacy', quantity: 100 }),
    move('out', { document_id: 't1', location: 'store', quantity: -100 }),
    move('r', { kind: 'delivery', location: 'store', quantity: 1200 }),
  ]
  const document = {
    location: 'pharmacy',
    doc_date: '2026-12-27',
    created_at: '2026-12-27T08:00:00Z',
  }

  it('shows both ends of a transfer and what was left at each place', () => {
    const lines = movementLines({
      movements,
      documents: new Map([
        [
          't1',
          {
            ...document,
            transfer_confirmed_at: '2026-12-27T09:00:00Z',
            transfer_confirmed_by: 'pharmacist',
          },
        ],
      ]),
      now: { store: 1240, pharmacy: 320 },
    })
    expect(lines.map((l) => [l.kind, l.leftAfter])).toEqual([
      ['dispense', 320],
      ['transfer_received', 340],
      ['sent_to_pharmacy', 1240],
      ['delivery', 1340],
    ])
    expect(lines[1]!.by).toBe('pharmacist')
    expect(lines[1]!.at).toBe('2026-12-27T09:00:00Z')
    expect(lines[2]!.by).toBe('keeper')
  })

  it('says that nobody has confirmed a transfer yet', () => {
    const lines = movementLines({
      movements: [movements[1]!],
      documents: new Map([['t1', document]]),
      now: { store: 0, pharmacy: 100 },
    })
    expect(lines[0]!.kind).toBe('transfer_waiting')
    expect(lines[0]!.by).toBe('keeper')
  })

  it('names what did not arrive', () => {
    const lines = movementLines({
      movements: [
        move('a', { document_id: 't1', location: 'store', quantity: 5 }),
        move('b', { document_id: 't1', location: 'pharmacy', quantity: -5 }),
      ],
      documents: new Map([['t1', document]]),
      now: { store: 5, pharmacy: 95 },
    })
    expect(lines.map((l) => l.kind)).toEqual(['not_arrived', 'not_arrived'])
  })

  it('names what comes back from the pharmacy', () => {
    const lines = movementLines({
      movements: [
        move('out', { document_id: 't2', location: 'pharmacy', quantity: -5 }),
        move('in', { document_id: 't2', location: 'store', quantity: 5 }),
      ],
      documents: new Map([['t2', { ...document, location: 'store' }]]),
      now: { store: 5, pharmacy: 0 },
    })
    expect(lines.map((l) => l.kind)).toEqual([
      'returned_to_store',
      'received_back',
    ])
  })
})

describe('typedLater', () => {
  it('needs more than one day between the paper and the entry', () => {
    expect(typedLater('2026-12-25', '2026-12-27T08:00:00Z')).toBe(true)
    expect(typedLater('2026-12-26', '2026-12-27T08:00:00Z')).toBe(false)
  })
})

describe('countSummary', () => {
  it('counts what is right, different and without a reason', () => {
    const line = { systemAtCompare: 10, reason: null }
    expect(
      countSummary([
        { ...line, counted: 10, system: 10 },
        { ...line, counted: 7, system: 10 },
        { ...line, counted: 12, system: 10, reason: 'not_known' },
      ]),
    ).toEqual({ counted: 3, different: 2, matched: 1, reasonsMissing: 1 })
  })
})

describe('splitIntoPacks', () => {
  it('gives whole packs and the pieces over', () => {
    expect(splitIntoPacks(1240, 100)).toEqual({ packs: 12, pieces: 40 })
    expect(splitIntoPacks(7, 1)).toEqual({ packs: 7, pieces: 0 })
  })
})

describe('earlierBatch', () => {
  const batch = (number: string, expiry: string, quantity = 5) => ({
    batch_id: number,
    batch_number: number,
    expiry_date: expiry,
    is_not_known: false,
    quantity,
  })
  const batches = [
    batch('OLD', '2026-11-30'),
    batch('EMPTY', '2027-01-31', 0),
    batch('FIRST', '2027-03-31'),
    batch('LATER', '2028-04-30'),
  ]

  it('names the usable batch that expires before the scanned one', () => {
    expect(earlierBatch(batches, 'later', '2026-12-27')).toBe('FIRST')
  })

  it('says nothing for the first batch, an unknown one or no number', () => {
    expect(earlierBatch(batches, 'FIRST', '2026-12-27')).toBeNull()
    expect(earlierBatch(batches, 'X1', '2026-12-27')).toBeNull()
    expect(earlierBatch(batches, null, '2026-12-27')).toBeNull()
  })

  it('adds up all batches', () => {
    expect(totalOf(batches)).toBe(15)
  })
})

describe('batchState', () => {
  const state = (change: object) =>
    batchState({
      isNotKnown: false,
      expiryDate: '2028-04-30',
      quantity: 10,
      todayIso: '2026-12-27',
      expiryWarningDays: 90,
      ...change,
    })

  it('says whether a batch may still go out', () => {
    expect(state({})).toBe('usable')
    expect(state({ expiryDate: '2027-01-31' })).toBe('expiring')
    expect(state({ expiryDate: '2026-11-30' })).toBe('expired')
    expect(state({ expiryDate: '2026-11-30', quantity: 0 })).toBe('empty')
    expect(state({ isNotKnown: true, expiryDate: null })).toBe('not_known')
  })
})
