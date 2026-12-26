import { describe, expect, it } from 'vitest'
import {
  addToBillDraft,
  billDraftPayload,
  billDraftSmallestCount,
  billDraftSums,
  setBillDraftQuantity,
  setBillDraftUnit,
  type BillDraftOption,
} from '@/rules/billDraft'

const units = [
  { id: 'u1', name: 'tablet', size: 1, selling_price: 100 },
  { id: 'u10', name: 'strip', size: 10, selling_price: null },
]
const drug: BillDraftOption = {
  kind: 'product',
  serviceId: null,
  productId: 'p1',
  name: 'Paracetamol 500 mg',
  unitId: 'u1',
  unitName: 'tablet',
  unitSize: 1,
  units,
  price: 100,
}
const test: BillDraftOption = {
  kind: 'service',
  serviceId: 's1',
  productId: null,
  name: 'Dressing',
  unitName: 'unit',
  unitSize: 1,
  price: null,
}

describe('rows typed on a bill', () => {
  it('raises the quantity when the same item is added again', () => {
    const lines = addToBillDraft(addToBillDraft([], drug, 'a'), drug, 'b')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ id: 'a', quantity: 2 })
  })

  it('keeps an item given at another time on its own row', () => {
    const givenAt = '2026-12-20T08:00:00.000Z'
    const lines = addToBillDraft(
      addToBillDraft([], drug, 'a'),
      { ...drug, givenAt },
      'b',
    )
    expect(lines.map((l) => l.given_at)).toEqual([null, givenAt])
  })

  it('keeps the quantity a whole number of at least 1', () => {
    const lines = addToBillDraft([], drug, 'a')
    expect(setBillDraftQuantity(lines, 'a', 0)[0].quantity).toBe(1)
    expect(setBillDraftQuantity(lines, 'a', 2.9)[0].quantity).toBe(2)
    expect(setBillDraftQuantity(lines, 'a', 123456)[0].quantity).toBe(9999)
  })

  it('takes the price of the chosen unit, from the piece when it has none', () => {
    const lines = setBillDraftUnit(addToBillDraft([], drug, 'a'), 'a', 'u10')
    expect(lines[0]).toMatchObject({
      unit_name: 'strip',
      unit_size: 10,
      unit_price: 1000,
    })
    expect(billDraftSmallestCount(lines, 'p1')).toBe(10)
  })

  it('adds up the priced rows and counts the ones without a price', () => {
    let lines = addToBillDraft([], drug, 'a')
    lines = setBillDraftQuantity(lines, 'a', 3)
    lines = addToBillDraft(lines, test, 'b')
    expect(billDraftSums(lines)).toEqual({ total: 300, missingPrices: 1 })
  })

  it('sends one given time for all rows, or the time of each row', () => {
    const lines = addToBillDraft(addToBillDraft([], drug, 'a'), test, 'b')
    const when = '2026-12-26T08:00:00.000Z'
    expect(billDraftPayload(lines, when).map((l) => l.given_at)).toEqual([
      when,
      when,
    ])
    expect(billDraftPayload(lines)[1]).toMatchObject({
      amount: null,
      given_at: null,
    })
  })
})
