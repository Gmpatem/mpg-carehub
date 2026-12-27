import { describe, expect, it } from 'vitest'
import {
  addPick,
  allocateForRow,
  allocateRows,
  countWithUnit,
  isAddedAfterPayment,
  picksTotal,
  pickWithUnit,
  shiftProductCounts,
  shiftProductRows,
  shiftReference,
  smallestOfPick,
  unitForCount,
  unseenHandovers,
  type DrugPick,
} from '@/rules/dispense'

const TODAY = '2026-12-27'

const pick = (over: Partial<DrugPick> = {}): DrugPick => ({
  itemId: 'i1',
  productId: 'p1',
  name: 'Gloves',
  unitId: 'box',
  unitName: 'box',
  unitSize: 10,
  unitPrice: 450,
  units: [
    { id: 'piece', name: 'piece', size: 1, selling_price: 50 },
    { id: 'box', name: 'box', size: 10, selling_price: 450 },
  ],
  quantity: 1,
  ...over,
})

const batch = (
  batch_id: string,
  quantity: number,
  expiry_date: string | null,
  is_not_known = false,
) => ({
  batch_id,
  batch_number: is_not_known ? null : batch_id,
  expiry_date,
  is_not_known,
  quantity,
})

describe('drugs chosen for a patient', () => {
  it('adds a new drug, and raises one that is there in the pack it shows', () => {
    const first = addPick([], pick())
    expect(first.raised).toBe(false)
    expect(first.picks).toHaveLength(1)

    const second = addPick(
      first.picks,
      pick({ itemId: 'i2', unitId: 'piece', unitName: 'piece', unitSize: 1 }),
    )
    expect(second.raised).toBe(true)
    expect(second.picks).toHaveLength(1)
    expect(second.pick).toMatchObject({
      itemId: 'i1',
      unitId: 'box',
      quantity: 2,
    })
  })

  it('takes the price and the size of another pack', () => {
    const pieces = pickWithUnit(pick({ quantity: 3 }), 'piece')
    expect(pieces).toMatchObject({ unitSize: 1, unitPrice: 50, quantity: 3 })
    expect(pickWithUnit(pieces, 'unknown')).toBe(pieces)
  })

  it('adds up the money without drugs that have no price', () => {
    expect(
      picksTotal([
        pick({ quantity: 2 }),
        pick({ itemId: 'i2', unitPrice: null, quantity: 5 }),
      ]),
    ).toBe(900)
    expect(smallestOfPick(pick({ quantity: 3 }))).toBe(30)
  })
})

describe('batches for the rows of a patient', () => {
  const batches = [
    batch('late', 20, '2028-05-31'),
    batch('early', 5, '2027-03-31'),
    batch('old', 50, '2026-10-31'),
  ]
  const forRow = (quantity: number, pickedBatchId?: string) =>
    allocateForRow({
      batches,
      quantity,
      todayIso: TODAY,
      notKnownBatchId: 'nk',
      pickedBatchId,
    }).allocations.map((a) => [a.batch_id, a.quantity])

  it('takes the earliest expiry first and never an expired batch', () => {
    expect(forRow(8)).toEqual([
      ['early', 5],
      ['late', 3],
    ])
  })

  it('takes a picked batch first, but not an expired one', () => {
    expect(forRow(8, 'late')).toEqual([['late', 8]])
    expect(forRow(22, 'late')).toEqual([
      ['late', 20],
      ['early', 2],
    ])
    expect(forRow(2, 'old')).toEqual([['early', 2]])
  })

  it('never gives the same tablet to two rows', () => {
    const stock = allocateRows({
      rows: [
        { id: 'a', productId: 'p1', left: 5, giveNow: 5 },
        { id: 'b', productId: 'p1', left: 4, giveNow: 4 },
      ],
      batchesByProduct: new Map([['p1', batches]]),
      pickedBatches: {},
      todayIso: TODAY,
      expiryWarningDays: 100,
      notKnownBatchId: () => 'nk',
    })
    expect(stock.get('a')?.allocations[0]?.batch_id).toBe('early')
    expect(stock.get('a')?.expiresSoon).toBe(true)
    expect(stock.get('b')?.allocations).toHaveLength(1)
    expect(stock.get('b')?.allocations[0]?.batch_id).toBe('late')
    expect(stock.get('b')?.noneInDate).toBe(false)
  })

  it('says so when only expired stock is left', () => {
    const none = allocateForRow({
      batches: [batch('old', 50, '2026-10-31')],
      quantity: 2,
      todayIso: TODAY,
      notKnownBatchId: 'nk',
    })
    expect(none.noneInDate).toBe(true)
  })
})

describe('added after payment', () => {
  it('marks a line only when it is newer than the payment and not paid', () => {
    const at = (createdAt: string, balance: number) =>
      isAddedAfterPayment({
        createdAt,
        lastPaymentAt: '2026-12-27T09:00:00Z',
        balance,
      })
    expect(at('2026-12-27T10:00:00Z', 500)).toBe(true)
    expect(at('2026-12-27T10:00:00Z', 0)).toBe(false)
    expect(at('2026-12-27T08:00:00Z', 500)).toBe(false)
    expect(
      isAddedAfterPayment({
        createdAt: '2026-12-27T10:00:00Z',
        lastPaymentAt: null,
        balance: 500,
      }),
    ).toBe(false)
  })
})

describe('counts with their unit', () => {
  it('writes one and many in both languages', () => {
    expect(unitForCount('tablet', 1, 'en')).toBe('tablet')
    expect(unitForCount('tablet', 10, 'en')).toBe('tablets')
    expect(unitForCount('box', 2, 'en')).toBe('boxes')
    expect(unitForCount('comprimé', 2, 'fr')).toBe('comprimés')
    expect(unitForCount('comprimé', 0, 'fr')).toBe('comprimé')
    expect(unitForCount('ml', 5, 'en')).toBe('ml')
  })

  it('uses the billed pack only for whole packs', () => {
    const pack = { unitName: 'box', unitSize: 10, smallestUnitName: 'piece' }
    expect(countWithUnit(20, pack, 'en')).toBe('2 boxes')
    expect(countWithUnit(15, pack, 'en')).toBe('15 pieces')
  })
})

describe('the shift of a pharmacist', () => {
  const move = (
    kind: string,
    product_id: string,
    quantity: number,
    time: string,
    reason?: string,
  ) => ({
    kind,
    product_id,
    quantity,
    reason,
    created_at: `2026-12-27T${time}:00Z`,
  })

  it('adds up each product and leaves other movements out', () => {
    const { rows, periodFrom } = shiftProductRows(
      [
        move('received', 'a', 100, '06:00'),
        move('dispense', 'b', -4, '09:00'),
        move('dispense', 'a', -10, '08:00'),
        move('dispense', 'a', -5, '08:30'),
        move('return', 'a', 2, '10:00'),
        move('removed', 'b', -1, '11:00', 'damaged'),
        move('removed', 'b', -1, '11:30', 'damaged'),
      ],
      (id) => ({
        name: id === 'a' ? 'Paracetamol' : 'Amoxicillin',
        unitName: 'x',
      }),
    )
    expect(periodFrom).toBe('2026-12-27T08:00:00Z')
    expect(rows.map((r) => r.name)).toEqual(['Amoxicillin', 'Paracetamol'])
    expect(rows[0]).toMatchObject({
      givenOut: 4,
      takenBack: 0,
      removed: 2,
      reasons: ['damaged'],
    })
    expect(rows[1]).toMatchObject({ givenOut: 15, takenBack: 2, removed: 0 })
    expect(shiftProductCounts(rows)).toEqual({
      dispensed: 2,
      returned: 1,
      removed: 1,
    })
  })

  it('names a shift the same way every time', () => {
    const id = '019b5d2e-7c11-7000-8000-000000000001'
    expect(shiftReference('PH', id)).toMatch(/^PH-\d{4}$/)
    expect(shiftReference('PH', id)).toBe(shiftReference('PH', id))
  })
})

describe('handover to the next pharmacist', () => {
  const shift = (
    id: string,
    pharmacist_id: string,
    closed_at: string,
    note: string | null = null,
  ) => ({ id, pharmacist_id, closed_at, note })
  const unseen = (
    shifts: ReturnType<typeof shift>[],
    seen: readonly string[] = [],
  ) =>
    unseenHandovers({
      shifts,
      staffId: 'me',
      seenIds: new Set(seen),
      dayStartIso: '2026-12-27T00:00:00Z',
    }).map((s) => s.id)

  it('shows the newest first and never one that was seen', () => {
    const shifts = [
      shift('one', 'esther', '2026-12-26T18:00:00Z', 'Low stock'),
      shift('two', 'paul', '2026-12-27T08:00:00Z'),
    ]
    expect(unseen(shifts)).toEqual(['two', 'one'])
    expect(unseen(shifts, ['two'])).toEqual(['one'])
  })

  it('leaves out an older shift without a note, but keeps a note', () => {
    expect(
      unseen([
        shift('mine', 'me', '2026-12-27T07:00:00Z'),
        shift('quiet', 'paul', '2026-12-27T06:00:00Z'),
        shift('note', 'paul', '2026-12-27T05:00:00Z', 'Check the fridge'),
      ]),
    ).toEqual(['note'])
  })

  it('shows an own note again only on a later day', () => {
    expect(
      unseen([shift('today', 'me', '2026-12-27T07:00:00Z', 'Fridge')]),
    ).toEqual([])
    expect(
      unseen([shift('before', 'me', '2026-12-26T18:00:00Z', 'Fridge')]),
    ).toEqual(['before'])
  })
})
