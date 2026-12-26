export const GS1_SEPARATOR = String.fromCharCode(29)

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

export function normalizeBarcodeForStorage(raw: string): string {
  const clean = raw.trim()
  if (
    /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(clean) &&
    hasValidGs1CheckDigit(clean)
  ) {
    return clean.padStart(14, '0')
  }
  return clean
}

export interface ParsedGs1Payload {
  isGs1: true
  gtin: string
  batchNumber: string | null
  expiryDate: string | null
  batchAmbiguous: boolean
}

function lastDayOfMonthIso(year: number, month1To12: number): string {
  const dt = new Date(Date.UTC(year, month1To12, 0))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseGs1ExpiryYYMMDD(raw: string): string | null {
  if (!/^\d{6}$/.test(raw)) return null
  const yy = Number(raw.slice(0, 2))
  const mm = Number(raw.slice(2, 4))
  const dd = Number(raw.slice(4, 6))
  if (mm < 1 || mm > 12) return null
  if (dd > 31) return null // dd === 00 is valid (last day of month)
  const year = 2000 + yy
  return lastDayOfMonthIso(year, mm)
}

/**
 * Parses a GS1 DataMatrix / QR element string (after stripping symbology prefix like ]d2, ]Q3, ]C1).
 * Extracts:
 * - AI (01): 14-digit GTIN (validated check digit)
 * - AI (17): Expiry date YYMMDD -> stored as last day of its month (day 00 valid)
 * - AI (10): Batch/lot number (max 20 chars). If no GS separator (char 29) ends a variable-length
 *   batch and trailing data may contain another AI, leaves batchNumber null (never guesses).
 */
export function parseGs1ElementString(raw: string): ParsedGs1Payload | null {
  const cleaned = raw.replace(/^\]d2|^\]Q3|^\]C1|^\]e0|^\]E0/i, '').trim()
  if (!cleaned.startsWith('01') || cleaned.length < 18) return null
  const gtin = cleaned.slice(2, 16)
  if (!/^\d{14}$/.test(gtin) || !hasValidGs1CheckDigit(gtin)) return null

  const rest = cleaned.slice(16)
  let pos = 0
  let batchNumber: string | null = null
  let expiryDate: string | null = null
  let batchAmbiguous = false

  while (pos < rest.length) {
    if (rest[pos] === GS1_SEPARATOR) {
      pos += 1
      continue
    }

    const ai2 = rest.slice(pos, pos + 2)
    if (ai2 === '17' && pos + 8 <= rest.length) {
      const exp = parseGs1ExpiryYYMMDD(rest.slice(pos + 2, pos + 8))
      if (exp) expiryDate = exp
      pos += 8
      continue
    }
    if (
      (ai2 === '11' || ai2 === '13' || ai2 === '15') &&
      pos + 8 <= rest.length
    ) {
      // Other fixed 6-digit date AIs — skip safely
      pos += 8
      continue
    }
    if (ai2 === '10') {
      const after = rest.slice(pos + 2)
      const gsIdx = after.indexOf(GS1_SEPARATOR)
      if (gsIdx >= 0) {
        const candidate = after.slice(0, gsIdx).trim().toUpperCase()
        if (candidate.length > 0 && candidate.length <= 20) {
          batchNumber = candidate
        }
        pos += 2 + gsIdx + 1
        continue
      }
      // No GS separator after AI (10)
      if (after.length <= 20 && !/(?:17|21|11|13|15)\d{6,}/.test(after)) {
        const candidate = after.trim().toUpperCase()
        if (candidate.length > 0) {
          batchNumber = candidate
        }
      } else {
        // Variable-length batch without GS delimiter — never guess where it ends
        batchNumber = null
        batchAmbiguous = true
      }
      break
    }
    if (ai2 === '21' || ai2 === '30' || ai2 === '37') {
      const after = rest.slice(pos + 2)
      const gsIdx = after.indexOf(GS1_SEPARATOR)
      if (gsIdx >= 0) {
        pos += 2 + gsIdx + 1
        continue
      }
      break
    }
    break
  }

  return {
    isGs1: true,
    gtin,
    batchNumber,
    expiryDate,
    batchAmbiguous,
  }
}
