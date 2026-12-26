import { describe, expect, it } from 'vitest'
import {
  GS1_SEPARATOR,
  hasValidGs1CheckDigit,
  normalizeBarcodeForStorage,
  parseGs1ElementString,
} from '@/lib/gs1'

describe('GS1 parsing (Item 15)', () => {
  it('validates check digits and pads valid GTINs to 14 digits', () => {
    expect(hasValidGs1CheckDigit('6291041500213')).toBe(true)
    expect(hasValidGs1CheckDigit('6291041500214')).toBe(false)
    expect(normalizeBarcodeForStorage('6291041500213')).toBe('06291041500213')
  })

  it('extracts GTIN, batch (10), and expiry (17) including day 00 as last day of month', () => {
    const raw = `]d201062910415002131727040010PC1103${GS1_SEPARATOR}21SER999`
    const parsed = parseGs1ElementString(raw)
    expect(parsed).toEqual({
      isGs1: true,
      gtin: '06291041500213',
      batchNumber: 'PC1103',
      expiryDate: '2027-04-30',
      batchAmbiguous: false,
    })
  })

  it('handles batch (10) followed by GS separator and expiry (17)', () => {
    const raw = `010629104150021310AB2027${GS1_SEPARATOR}17280200`
    const parsed = parseGs1ElementString(raw)
    expect(parsed).toEqual({
      isGs1: true,
      gtin: '06291041500213',
      batchNumber: 'AB2027',
      expiryDate: '2028-02-29',
      batchAmbiguous: false,
    })
  })

  it('leaves batch empty when GS separator is missing and end is ambiguous', () => {
    const raw = '010629104150021310LOT12317270430'
    const parsed = parseGs1ElementString(raw)
    expect(parsed?.gtin).toBe('06291041500213')
    expect(parsed?.batchNumber).toBeNull()
    expect(parsed?.batchAmbiguous).toBe(true)
  })
})
