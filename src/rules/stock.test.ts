import { describe, expect, it } from 'vitest'
import {
  computeBatchId,
  computeLeftToDispense,
  computeProductStockWarnings,
  computeStockValue,
  formatBoxesAndPieces,
  formatSmallestAsPacks,
  listUndispensedItems,
  mergeProductDraftRow,
  packsToSmallest,
  parseExpiryMonthYear,
  pickProductsToCountThisWeek,
  pickScannedProductUnit,
  resolveUnitSellingPrice,
  selectBatchesForOutflow,
} from '@/rules/stock'

describe('stock rules', () => {
  it('generates deterministic UUIDv5 batch ids ignoring case and whitespace', () => {
    const a = computeBatchId('clinic-1', 'prod-1', '  ab123 ', '2027-06-30')
    const b = computeBatchId('clinic-1', 'prod-1', 'AB123', '2027-06-30')
    const c = computeBatchId('clinic-1', 'prod-1', 'AB124', '2027-06-30')
    const nk1 = computeBatchId('clinic-1', 'prod-1', null, null, true)
    const nk2 = computeBatchId('clinic-1', 'prod-1', 'ignored', null, true)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(nk1).toBe(nk2)
    expect(nk1).not.toBe(a)
  })

  it('converts packs to smallest units and formats back as packs + remainder', () => {
    expect(packsToSmallest(3, 100)).toBe(300)
    expect(formatSmallestAsPacks(1180, 6)).toBe('196 × 6 + 4')
    expect(formatSmallestAsPacks(2400, 100)).toBe('24 × 100')
    expect(formatSmallestAsPacks(4, 10)).toBe('4')
  })

  it('parses MM/YYYY expiry to the last day of that month', () => {
    expect(parseExpiryMonthYear('02/2027')).toEqual({
      ok: true,
      isoDate: '2027-02-28',
    })
    expect(parseExpiryMonthYear('02/2028')).toEqual({
      ok: true,
      isoDate: '2028-02-29',
    })
    expect(parseExpiryMonthYear('13/2027')).toEqual({
      ok: false,
      error: 'month',
    })
  })

  it('chooses earliest expiry first, skips expired, splits across batches, and falls back correctly', () => {
    const today = '2026-12-26'
    const res = selectBatchesForOutflow(
      [
        {
          batch_id: 'expired',
          batch_number: 'EX1',
          expiry_date: '2026-11-30',
          is_not_known: false,
          quantity: 100,
        },
        {
          batch_id: 'b2',
          batch_number: 'PC1147',
          expiry_date: '2028-03-31',
          is_not_known: false,
          quantity: 20,
        },
        {
          batch_id: 'b1',
          batch_number: 'PC1103',
          expiry_date: '2027-04-30',
          is_not_known: false,
          quantity: 12,
        },
      ],
      20,
      today,
      'nk-id',
    )
    expect(res.skippedExpired).toBe(true)
    expect(res.noneInDate).toBe(false)
    expect(res.shortfall).toBe(0)
    expect(res.allocations).toEqual([
      {
        batch_id: 'b1',
        batch_number: 'PC1103',
        expiry_date: '2027-04-30',
        is_not_known: false,
        quantity: 12,
      },
      {
        batch_id: 'b2',
        batch_number: 'PC1147',
        expiry_date: '2028-03-31',
        is_not_known: false,
        quantity: 8,
      },
    ])

    // Shortfall goes against the newest unexpired batch
    const shortRes = selectBatchesForOutflow(
      [
        {
          batch_id: 'b1',
          batch_number: 'PC1103',
          expiry_date: '2027-04-30',
          is_not_known: false,
          quantity: 5,
        },
        {
          batch_id: 'b2',
          batch_number: 'PC1147',
          expiry_date: '2028-03-31',
          is_not_known: false,
          quantity: 3,
        },
      ],
      15,
      today,
      'nk-id',
    )
    expect(shortRes.shortfall).toBe(7)
    expect(shortRes.allocations).toEqual([
      {
        batch_id: 'b1',
        batch_number: 'PC1103',
        expiry_date: '2027-04-30',
        is_not_known: false,
        quantity: 5,
      },
      {
        batch_id: 'b2',
        batch_number: 'PC1147',
        expiry_date: '2028-03-31',
        is_not_known: false,
        quantity: 10,
      },
    ])

    // None in date -> "Not known" batch, never expired
    const noneRes = selectBatchesForOutflow(
      [
        {
          batch_id: 'expired',
          batch_number: 'EX1',
          expiry_date: '2026-10-31',
          is_not_known: false,
          quantity: 50,
        },
      ],
      15,
      today,
      'nk-id',
    )
    expect(noneRes.skippedExpired).toBe(true)
    expect(noneRes.noneInDate).toBe(true)
    expect(noneRes.allocations).toEqual([
      {
        batch_id: 'nk-id',
        batch_number: null,
        expiry_date: null,
        is_not_known: true,
        quantity: 15,
      },
    ])
  })

  it('computes left to dispense and take-off return limits accurately', () => {
    // 6 vials dispensed, 2 returned -> 2 left to dispense & 2 returnable to take off bill
    const r = computeLeftToDispense({
      itemQuantity: 6,
      unitSize: 1,
      takenOffUnits: 0,
      dispensedSmallest: 6,
      returnedSmallest: 2,
    })
    expect(r.leftSmallest).toBe(2)
    expect(r.maxTakeOffUnits).toBe(2)
    expect(r.returnedNotTakenOffUnits).toBe(2)

    // After taking 2 off the bill -> 0 left to dispense & 0 more to take off
    const after = computeLeftToDispense({
      itemQuantity: 6,
      unitSize: 1,
      takenOffUnits: 2,
      dispensedSmallest: 6,
      returnedSmallest: 2,
    })
    expect(after.leftSmallest).toBe(0)
    expect(after.maxTakeOffUnits).toBe(0)
    expect(after.returnedNotTakenOffUnits).toBe(0)
  })

  it('Item 13: formats boxes + pieces, picks scanned unit with price fallback, and merges draft rows in current unit', () => {
    const labels = { box: 'box', boxes: 'boxes' }
    expect(formatBoxesAndPieces(34, 10, labels)).toBe('3 boxes + 4')
    expect(formatBoxesAndPieces(30, 10, labels)).toBe('3 boxes')
    expect(formatBoxesAndPieces(12, 10, labels)).toBe('1 box + 2')
    expect(formatBoxesAndPieces(9, 10, labels)).toBe('9')
    expect(formatBoxesAndPieces(29, 10, labels)).toBe('2 boxes + 9')

    const gloveUnits = [
      { id: 'piece', size: 1, selling_price: 50 },
      { id: 'box', size: 10, selling_price: null },
    ]
    expect(pickScannedProductUnit(gloveUnits, 'box')?.id).toBe('piece')

    const capUnits = [
      { id: 'piece', size: 1, selling_price: 100 },
      { id: 'box', size: 100, selling_price: 9000 },
    ]
    expect(pickScannedProductUnit(capUnits, 'box')?.id).toBe('box')

    const first = mergeProductDraftRow([], {
      product_id: 'p1',
      unit_id: 'box',
      quantity: 1,
    })
    expect(first.merged).toBe(false)
    expect(first.rows).toHaveLength(1)

    const second = mergeProductDraftRow(first.rows, {
      product_id: 'p1',
      unit_id: 'piece',
      quantity: 1,
    })
    expect(second.merged).toBe(true)
    expect(second.rows[0].unit_id).toBe('box')
    expect(second.rows[0].quantity).toBe(2)
  })

  it('computes product stock warnings with worst priority order and unrounded stock value', () => {
    const w = computeProductStockWarnings({
      active: true,
      storeQty: 5,
      pharmacyQty: 2,
      lowStockLevel: 10,
      batches: [
        { expiry_date: '2026-11-30', is_not_known: false, quantity: 3 },
        { expiry_date: '2027-02-28', is_not_known: false, quantity: 4 },
      ],
      todayIsoDate: '2026-12-26',
    })
    expect(w.worst).toBe('expired')
    expect(w.all).toEqual(['expired', 'expiring', 'low'])

    // 100 tablets at 1,500 per box of 100 = 1,500 (never rounded per tablet)
    // Plus 50 tablets at 1,500 per box of 100 = 750 -> 2,250 total
    const v = computeStockValue([
      { quantity: 100, unit_cost: 1500, cost_unit_size: 100 },
      { quantity: 50, unit_cost: 1500, cost_unit_size: 100 },
      { quantity: 20, unit_cost: null, cost_unit_size: null },
    ])
    expect(v).toEqual({ totalValue: 2250, unknownCostCount: 1 })
  })

  it('picks 10 products to count this week (6 high value/diff, 4 oldest, excluding <7d)', () => {
    const now = Date.parse('2026-12-26T12:00:00.000Z')
    const daysAgo = (d: number) =>
      new Date(now - d * 24 * 60 * 60 * 1000).toISOString()
    const picked = pickProductsToCountThisWeek(
      [
        {
          productId: 'recent',
          lastCountedAt: daysAgo(3),
          valueMoved30d: 999999,
          hadDiff90d: true,
        },
        {
          productId: 'diff1',
          lastCountedAt: daysAgo(15),
          valueMoved30d: 100,
          hadDiff90d: true,
        },
        {
          productId: 'val1',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 50000,
          hadDiff90d: false,
        },
        {
          productId: 'val2',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 40000,
          hadDiff90d: false,
        },
        {
          productId: 'val3',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 30000,
          hadDiff90d: false,
        },
        {
          productId: 'val4',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 20000,
          hadDiff90d: false,
        },
        {
          productId: 'val5',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 10000,
          hadDiff90d: false,
        },
        {
          productId: 'val6',
          lastCountedAt: daysAgo(10),
          valueMoved30d: 5000,
          hadDiff90d: false,
        },
        {
          productId: 'old_never',
          lastCountedAt: null,
          valueMoved30d: 0,
          hadDiff90d: false,
        },
        {
          productId: 'old_120',
          lastCountedAt: daysAgo(120),
          valueMoved30d: 0,
          hadDiff90d: false,
        },
        {
          productId: 'old_90',
          lastCountedAt: daysAgo(90),
          valueMoved30d: 0,
          hadDiff90d: false,
        },
        {
          productId: 'old_60',
          lastCountedAt: daysAgo(60),
          valueMoved30d: 0,
          hadDiff90d: false,
        },
        {
          productId: 'old_30',
          lastCountedAt: daysAgo(30),
          valueMoved30d: 0,
          hadDiff90d: false,
        },
      ],
      now,
    )
    expect(picked).not.toContain('recent')
    expect(picked).toHaveLength(10)
    expect(picked.slice(0, 6)).toEqual([
      'diff1',
      'val1',
      'val2',
      'val3',
      'val4',
      'val5',
    ])
    expect(picked.slice(6)).toEqual([
      'old_never',
      'old_120',
      'old_90',
      'old_60',
    ])
  })

  it('derives unpriced box selling price from piece price while preserving own box price', () => {
    const gloveUnits = [
      { id: 'piece', size: 1, selling_price: 100 },
      { id: 'box', size: 10, selling_price: null },
    ]
    expect(resolveUnitSellingPrice(gloveUnits, 'box')).toEqual({
      price: 1000,
      fromPiece: true,
    })
    expect(resolveUnitSellingPrice(gloveUnits, 'piece')).toEqual({
      price: 100,
      fromPiece: false,
    })

    const capUnits = [
      { id: 'piece', size: 1, selling_price: 100 },
      { id: 'box', size: 100, selling_price: 9000 },
    ]
    expect(resolveUnitSellingPrice(capUnits, 'box')).toEqual({
      price: 9000,
      fromPiece: false,
    })

    const unpricedUnits = [
      { id: 'piece', size: 1, selling_price: null },
      { id: 'box', size: 10, selling_price: null },
    ]
    expect(resolveUnitSellingPrice(unpricedUnits, 'box')).toEqual({
      price: null,
      fromPiece: false,
    })
  })
})

describe('listUndispensedItems', () => {
  const line = {
    id: 'a',
    kind: 'product',
    quantity: 10,
    unit_size: 1,
    cancelled_at: null,
    takes_back_item_id: null,
  }

  it('lists drugs that were not, or not all, handed over', () => {
    const given = [{ bill_item_id: 'a', kind: 'dispense', quantity: 4 }]
    expect(listUndispensedItems([line], [])[0].left.leftSmallest).toBe(10)
    expect(listUndispensedItems([line], given)[0].left.leftSmallest).toBe(6)
  })

  it('leaves out services, cancelled rows and what was taken off', () => {
    const rows = [
      line,
      { ...line, id: 'off', quantity: -10, takes_back_item_id: 'a' },
      { ...line, id: 'gone', cancelled_at: '2026-12-26T08:00:00.000Z' },
      { ...line, id: 'svc', kind: 'service' },
    ]
    expect(listUndispensedItems(rows, [])).toEqual([])
  })
})
