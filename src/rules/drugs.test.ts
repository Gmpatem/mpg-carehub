import { describe, expect, it } from 'vitest'
import { uuidV5 } from '@/lib/uuidV5'
import {
  formatFormDisplay,
  formatUnitDisplay,
  hasActiveUnitPrice,
  matchesDrugSearch,
  smallestUnitForForm,
  validateBarcodeInput,
} from '@/rules/drugs'

describe('Stage 3 Step 6: drug, UUID v5, price and barcode rules', () => {
  it('generates stable RFC 4122 UUID v5 per hospital + drug key', () => {
    const clinicA = '11111111-1111-4111-8111-111111111111'
    const clinicB = '22222222-2222-4222-8222-222222222222'
    const id1 = uuidV5(clinicA, 'amoxicillin-500-mg-capsule')
    const id2 = uuidV5(clinicA, 'amoxicillin-500-mg-capsule')
    const idOtherClinic = uuidV5(clinicB, 'amoxicillin-500-mg-capsule')

    expect(id1).toBe(id2)
    expect(id1).not.toBe(idOtherClinic)
    expect(id1).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it('maps form codes to smallest unit codes and falls back to typed text', () => {
    expect(smallestUnitForForm('tablet')).toBe('tablet')
    expect(smallestUnitForForm('capsule')).toBe('capsule')
    expect(smallestUnitForForm('injection')).toBe('vial')
    expect(smallestUnitForForm('syrup')).toBe('bottle')
    expect(smallestUnitForForm('infusion')).toBe('bottle')
    expect(smallestUnitForForm('drops')).toBe('bottle')
    expect(smallestUnitForForm('lotion')).toBe('bottle')
    expect(smallestUnitForForm('solution')).toBe('bottle')
    expect(smallestUnitForForm('cream')).toBe('tube')
    expect(smallestUnitForForm('ointment')).toBe('tube')
    expect(smallestUnitForForm('sachet')).toBe('piece')
    expect(smallestUnitForForm('Custom bottle')).toBe('piece')

    const translate = (k: string) => ({ tablet: 'Comprimé' })[k]
    expect(formatFormDisplay('tablet', translate)).toBe('Comprimé')
    expect(formatFormDisplay('Custom bottle', translate)).toBe('Custom bottle')
    expect(formatUnitDisplay('Custom jar', translate)).toBe('Custom jar')
  })

  it('searches both English and French drug names without accents', () => {
    const drug = {
      en: 'Acetylsalicylic acid (aspirin)',
      fr: 'Acide acétylsalicylique (aspirine)',
      strength: '500 mg',
    }
    expect(matchesDrugSearch(drug, 'acetylsalicylique')).toBe(true)
    expect(matchesDrugSearch(drug, 'aspirin 500')).toBe(true)
    expect(matchesDrugSearch(drug, 'paracetamol')).toBe(false)
  })

  it('checks Price needed based on whether any active unit has a price', () => {
    expect(
      hasActiveUnitPrice([
        { size: 1, selling_price: null, active: true },
        { size: 100, selling_price: 2500, active: true },
      ]),
    ).toBe(true)
    expect(
      hasActiveUnitPrice([
        { size: 1, selling_price: null, active: true },
        { size: 100, selling_price: 2500, active: false },
      ]),
    ).toBe(false)
  })

  it('validates typed barcodes (6-48 alphanumeric, GS1 check digit on 8/12/13/14 digits)', () => {
    expect(validateBarcodeInput('4006381333931')).toEqual({ ok: true })
    expect(validateBarcodeInput('4006381333932')).toEqual({
      ok: false,
      error: 'bad_check_digit',
    })
    expect(validateBarcodeInput('4006')).toEqual({
      ok: false,
      error: 'invalid_format',
    })
    expect(validateBarcodeInput('MED-BOX-42')).toEqual({
      ok: false,
      error: 'invalid_format',
    })
    expect(validateBarcodeInput('MEDBOX42')).toEqual({ ok: true })
  })
})
