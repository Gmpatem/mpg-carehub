export const DRUG_FORM_CODES = [
  'tablet',
  'capsule',
  'syrup',
  'injection',
  'lotion',
  'cream',
  'solution',
  'infusion',
  'pessary',
  'drops',
  'sachet',
  'inhaler',
  'ointment',
  'piece',
] as const

export const SMALLEST_UNIT_CODES = [
  'tablet',
  'capsule',
  'vial',
  'bottle',
  'tube',
  'piece',
] as const

export type SmallestUnitCode = (typeof SMALLEST_UNIT_CODES)[number]

const BOTTLE_FORMS = new Set([
  'syrup',
  'infusion',
  'drops',
  'lotion',
  'solution',
])

const TUBE_FORMS = new Set(['cream', 'ointment'])

export function smallestUnitForForm(
  form: string | null | undefined,
): SmallestUnitCode {
  const clean = (form ?? '').trim().toLowerCase()
  if (clean === 'tablet') return 'tablet'
  if (clean === 'capsule') return 'capsule'
  if (clean === 'injection') return 'vial'
  if (BOTTLE_FORMS.has(clean)) return 'bottle'
  if (TUBE_FORMS.has(clean)) return 'tube'
  return 'piece'
}

export function formatFormDisplay(
  rawForm: string | null | undefined,
  translateKnown: (code: string) => string | undefined,
): string {
  const clean = (rawForm ?? '').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  if ((DRUG_FORM_CODES as readonly string[]).includes(lower)) {
    return translateKnown(lower) ?? clean
  }
  return clean
}

export function formatUnitDisplay(
  rawUnit: string | null | undefined,
  translateKnown: (code: string) => string | undefined,
): string {
  const clean = (rawUnit ?? '').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  if ((SMALLEST_UNIT_CODES as readonly string[]).includes(lower)) {
    return translateKnown(lower) ?? clean
  }
  return clean
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export function matchesDrugSearch(
  drug: { en: string; fr: string; strength?: string | null },
  query: string,
): boolean {
  const q = normalizeSearchText(query)
  if (!q) return true
  const tokens = q.split(/\s+/).filter(Boolean)
  const haystackEn = normalizeSearchText(`${drug.en} ${drug.strength ?? ''}`)
  const haystackFr = normalizeSearchText(`${drug.fr} ${drug.strength ?? ''}`)
  return tokens.every(
    (tok) => haystackEn.includes(tok) || haystackFr.includes(tok),
  )
}

export interface ProductUnitPriceCheck {
  size: number
  selling_price: number | null
  active: boolean
}

/**
 * Spec: "Price needed" means that NO active unit has a price.
 */
export function hasActiveUnitPrice(
  units: readonly ProductUnitPriceCheck[],
): boolean {
  return units.some((u) => u.active && u.selling_price !== null)
}

export function hasValidGs1CheckDigit(digits: string): boolean {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false
  let sum = 0
  for (let i = digits.length - 2, pos = 1; i >= 0; i -= 1, pos += 1) {
    const d = Number(digits[i])
    sum += pos % 2 === 1 ? d * 3 : d
  }
  const expected = (10 - (sum % 10)) % 10
  return expected === Number(digits[digits.length - 1])
}

export type BarcodeValidationResult =
  { ok: true } | { ok: false; error: 'invalid_format' | 'bad_check_digit' }

export function validateBarcodeInput(raw: string): BarcodeValidationResult {
  const clean = raw.trim()
  if (!/^[A-Za-z0-9]{6,48}$/.test(clean)) {
    return { ok: false, error: 'invalid_format' }
  }
  if (/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(clean)) {
    if (!hasValidGs1CheckDigit(clean)) {
      return { ok: false, error: 'bad_check_digit' }
    }
  }
  return { ok: true }
}
