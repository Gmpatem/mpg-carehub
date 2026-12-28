import { describe, expect, it } from 'vitest'
import { parseOfficePrice, canLetOwnPriceListCount } from '@/rules/officePrices'

describe('office price-list entry and fallback', () => {
  it('accepts whole prices in both display formats without changing the amount', () => {
    expect(parseOfficePrice('15,000')).toBe(15000)
    expect(parseOfficePrice('15\u202f000')).toBe(15000)
    expect(parseOfficePrice('0')).toBe(0)
    expect(parseOfficePrice('99,999,999')).toBe(99999999)
  })
  it('rejects negative, fractional, malformed and out-of-range drafts', () => {
    for (const value of ['', '-100', '1.5', '1,5', '1e3', 'x100', '100000000'])
      expect(parseOfficePrice(value)).toBeNull()
  })
  it('only releases an unanswered own list three days after the authoritative entry time', () => {
    const list = {
      entered_by: 'maker',
      status: 'waiting',
      entered_at: '2026-12-20T10:00:00Z',
      server_entered_at: '2026-12-24T10:00:00Z',
    }
    const boundary = Date.parse('2026-12-27T10:00:00Z')
    expect(canLetOwnPriceListCount(list, 'maker', boundary - 1)).toBe(false)
    expect(canLetOwnPriceListCount(list, 'maker', boundary)).toBe(true)
    expect(canLetOwnPriceListCount(list, 'reviewer', boundary)).toBe(false)
    expect(
      canLetOwnPriceListCount(
        { ...list, status: 'refused' },
        'maker',
        boundary,
      ),
    ).toBe(false)
    expect(
      canLetOwnPriceListCount(
        { ...list, server_entered_at: 'bad' },
        'maker',
        boundary,
      ),
    ).toBe(false)
  })
})
