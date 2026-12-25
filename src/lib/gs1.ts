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
