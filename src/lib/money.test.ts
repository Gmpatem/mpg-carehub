import { describe, expect, it } from 'vitest'
import { formatMoney } from '@/lib/money'

describe('formatMoney', () => {
  it('formats zero-decimal currencies in English and French', () => {
    expect(formatMoney(11250, 'XAF', 'en')).toBe('11,250')
    expect(formatMoney(11250, 'XAF', 'fr')).toBe('11\u202f250')
    expect(formatMoney(-2000, 'XAF', 'en', true)).toBe('\u22122,000 XAF')
  })

  it('formats two-decimal currencies without assuming a fixed currency', () => {
    expect(formatMoney(125050, 'USD', 'en', true)).toBe('1,250.50 USD')
    expect(formatMoney(125050, 'USD', 'fr', true)).toBe('1\u202f250,50 USD')
  })
})
