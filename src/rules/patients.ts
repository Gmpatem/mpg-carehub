export function formatPatientNumber(seq: number): string {
  return `P-${String(seq).padStart(4, '0')}`
}

export function normalizePatientSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  if (!phone) return ''
  return phone.replace(/\D+/g, '')
}

export function buildPatientSearchTokens(patient: {
  full_name: string
  patient_number: string
  phone?: string | null
  is_unknown_patient?: boolean
}): string[] {
  const tokens = new Set<string>()
  const normName = normalizePatientSearchText(patient.full_name)
  for (const part of normName.split(/[\s\-',./]+/)) {
    if (part) tokens.add(part)
  }
  if (patient.is_unknown_patient) {
    tokens.add('unknown')
    tokens.add('patient')
    tokens.add('inconnu')
  }
  const numLower = patient.patient_number.trim().toLowerCase()
  if (numLower) {
    tokens.add(numLower)
    const strippedPrefix = numLower.replace(/^p-/, '')
    if (strippedPrefix) {
      tokens.add(strippedPrefix)
      const unpadded = strippedPrefix.replace(/^0+/, '')
      if (unpadded) tokens.add(unpadded)
    }
  }
  const digits = normalizePhoneDigits(patient.phone)
  if (digits) tokens.add(digits)
  return Array.from(tokens)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function birthDateFromAge(
  ageValue: number,
  unit: 'years' | 'months',
  refDate: Date = new Date(),
): string {
  const clean = Math.max(0, Math.floor(ageValue))
  const year = refDate.getFullYear()
  const month = refDate.getMonth()
  const day = refDate.getDate()

  if (unit === 'years') {
    const targetYear = year - clean
    const daysInMonth = new Date(targetYear, month + 1, 0).getDate()
    const targetDay = Math.min(day, daysInMonth)
    return `${targetYear}-${pad2(month + 1)}-${pad2(targetDay)}`
  }

  const totalMonths = year * 12 + month - clean
  const targetYear = Math.floor(totalMonths / 12)
  const targetMonth = ((totalMonths % 12) + 12) % 12
  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate()
  const targetDay = Math.min(day, daysInMonth)
  return `${targetYear}-${pad2(targetMonth + 1)}-${pad2(targetDay)}`
}

export function ageFromBirthDate(
  birthDateIso: string | null | undefined,
  refDate: Date = new Date(),
): { value: number; unit: 'years' | 'months' } | null {
  if (!birthDateIso) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDateIso.trim())
  if (!m) return null
  const bYear = Number(m[1])
  const bMonth = Number(m[2]) - 1
  const bDay = Number(m[3])
  if (
    !Number.isFinite(bYear) ||
    bMonth < 0 ||
    bMonth > 11 ||
    bDay < 1 ||
    bDay > 31
  ) {
    return null
  }

  const rYear = refDate.getFullYear()
  const rMonth = refDate.getMonth()
  const rDay = refDate.getDate()

  let years = rYear - bYear
  if (rMonth < bMonth || (rMonth === bMonth && rDay < bDay)) {
    years -= 1
  }
  if (years >= 1) {
    return { value: years, unit: 'years' }
  }

  let months = (rYear - bYear) * 12 + (rMonth - bMonth)
  if (rDay < bDay) {
    months -= 1
  }
  return { value: Math.max(0, months), unit: 'months' }
}

export function comparePatientOrderNewestFirst(
  a: { id: string; created_at: string },
  b: { id: string; created_at: string },
): number {
  const timeCmp = b.created_at.localeCompare(a.created_at)
  if (timeCmp !== 0) return timeCmp
  return b.id.localeCompare(a.id)
}

export type VisitPaymentStatus = 'unpaid' | 'part_paid' | 'paid' | 'credit'

export interface VisitTotalsSummary {
  total: number
  paid: number
  balance: number
  status: VisitPaymentStatus
}

export function computeVisitTotals(
  billItems: readonly { amount: number | null; cancelled_at: string | null }[],
  payments: readonly { amount: number }[],
): VisitTotalsSummary {
  let total = 0
  for (const item of billItems) {
    if (item.cancelled_at === null && typeof item.amount === 'number') {
      total += item.amount
    }
  }
  let paid = 0
  for (const p of payments) {
    paid += p.amount
  }
  const balance = total - paid
  const status: VisitPaymentStatus =
    balance < 0
      ? 'credit'
      : balance === 0
        ? 'paid'
        : paid > 0
          ? 'part_paid'
          : 'unpaid'
  return { total, paid, balance, status }
}

export function isPotentialDuplicatePatient(
  candidate: {
    id: string
    full_name: string
    phone?: string | null
    is_unknown_patient?: boolean
  },
  input: {
    fullName: string
    phone?: string | null
    excludeId?: string
  },
): boolean {
  if (input.excludeId && candidate.id === input.excludeId) return false
  if (candidate.is_unknown_patient) return false

  const inputPhone = normalizePhoneDigits(input.phone)
  const candPhone = normalizePhoneDigits(candidate.phone)
  if (inputPhone.length >= 6 && candPhone && inputPhone === candPhone) {
    return true
  }

  const inputWords = normalizePatientSearchText(input.fullName)
    .split(/[\s\-',./]+/)
    .filter((w) => w.length >= 2)
  if (inputWords.length === 0) return false

  const candWords = normalizePatientSearchText(candidate.full_name)
    .split(/[\s\-',./]+/)
    .filter((w) => w.length >= 2)
  if (candWords.length === 0) return false

  if (inputWords.length === 1) {
    const w = inputWords[0]
    return w.length >= 3 && candWords.some((cw) => cw.startsWith(w))
  }

  let matchedWords = 0
  for (const iw of inputWords) {
    if (candWords.some((cw) => cw.startsWith(iw) || iw.startsWith(cw))) {
      matchedWords += 1
    }
  }
  return matchedWords >= Math.min(2, inputWords.length)
}
