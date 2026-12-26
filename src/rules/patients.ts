import { datePartsInTimeZone } from '@/lib/format'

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

export function matchesAllWords(haystack: string, query: string): boolean {
  const normQuery = normalizePatientSearchText(query)
  if (!normQuery) return true
  const normHay = normalizePatientSearchText(haystack)
  return normQuery.split(' ').every((w) => normHay.includes(w))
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
  const nameWords: string[] = []
  for (const part of normName.split(/[\s\-',./]+/)) {
    if (part) {
      tokens.add(part)
      nameWords.push(part)
    }
  }
  // Ordered word-pair keys (prefixed with \u0001 so single-word prefix queries never hit them)
  // make common 2-word searches like "Daniel E" or "Ekema M" resolve in one narrow index lookup.
  const pairCap = Math.min(nameWords.length, 5)
  for (let i = 0; i < pairCap; i += 1) {
    for (let j = 0; j < pairCap; j += 1) {
      if (i !== j) {
        tokens.add(`\u0001${nameWords[i]} ${nameWords[j]}`)
      }
    }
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
      tokens.add(`p${strippedPrefix}`)
      const unpadded = strippedPrefix.replace(/^0+/, '')
      if (unpadded) {
        tokens.add(unpadded)
        tokens.add(`p-${unpadded}`)
        tokens.add(`p${unpadded}`)
      }
    }
  }
  const digits = normalizePhoneDigits(patient.phone)
  if (digits) {
    tokens.add(digits)
    // Index every phone suffix of length >= 4 so trailing digits match directly
    for (let i = 1; i <= digits.length - 4; i += 1) {
      tokens.add(digits.slice(i))
    }
  }
  return Array.from(tokens)
}

export function tokenizePatientSearchQuery(query: string): {
  tokens: string[]
  phoneDigits: string
} {
  const norm = normalizePatientSearchText(query)
  const phoneDigits = normalizePhoneDigits(query)
  const tokens: string[] = []
  for (const rawPart of norm.split(/[\s',./]+/)) {
    if (!rawPart) continue
    if (/^p-\d+$/.test(rawPart)) {
      tokens.push(rawPart)
    } else {
      for (const sub of rawPart.split('-')) {
        if (sub) tokens.push(sub)
      }
    }
  }
  return { tokens, phoneDigits }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function birthDateFromAge(
  ageValue: number,
  unit: 'years' | 'months',
  refDate: Date = new Date(),
  timeZone?: string | null,
): string {
  const clean = Math.max(0, Math.floor(ageValue))
  const { year, month, day } = datePartsInTimeZone(refDate, timeZone)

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
  timeZone?: string | null,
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

  const {
    year: rYear,
    month: rMonth,
    day: rDay,
  } = datePartsInTimeZone(refDate, timeZone)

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
  a: { id: string; created_at: string; seq?: number | null },
  b: { id: string; created_at: string; seq?: number | null },
): number {
  const ta = Date.parse(a.created_at)
  const tb = Date.parse(b.created_at)
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return tb - ta
  }
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) {
    const timeCmp = b.created_at.localeCompare(a.created_at)
    if (timeCmp !== 0) return timeCmp
  }
  const seqDiff = (b.seq ?? 0) - (a.seq ?? 0)
  if (seqDiff !== 0) return seqDiff
  return b.id.localeCompare(a.id)
}

export type VisitPaymentStatus = 'unpaid' | 'part_paid' | 'paid' | 'credit'

export interface VisitTotalsSummary {
  total: number
  paid: number
  balance: number
  status: VisitPaymentStatus
}

export function computeVisitPaymentStatus(
  total: number,
  paid: number,
): VisitPaymentStatus {
  const balance = total - paid
  return balance < 0
    ? 'credit'
    : balance === 0
      ? 'paid'
      : paid > 0
        ? 'part_paid'
        : 'unpaid'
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
  return {
    total,
    paid,
    balance,
    status: computeVisitPaymentStatus(total, paid),
  }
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

  const inputWords = Array.from(
    new Set(
      normalizePatientSearchText(input.fullName)
        .split(/[\s\-',./]+/)
        .filter(Boolean),
    ),
  )
  const candWords = Array.from(
    new Set(
      normalizePatientSearchText(candidate.full_name)
        .split(/[\s\-',./]+/)
        .filter(Boolean),
    ),
  )

  const shorter = inputWords.length <= candWords.length ? inputWords : candWords
  const longerSet = new Set(
    inputWords.length <= candWords.length ? candWords : inputWords,
  )

  return shorter.length >= 2 && shorter.every((w) => longerSet.has(w))
}

export type NewPatientProblem = 'missing' | 'invalid'

/** What still has to be filled in before a new patient can be saved. */
export function checkNewPatient(input: {
  fullName: string
  sex: string
  age: string
}): Partial<Record<'fullName' | 'sex' | 'age', NewPatientProblem>> {
  const problems: Partial<
    Record<'fullName' | 'sex' | 'age', NewPatientProblem>
  > = {}
  const age = input.age.replace(/\s+/g, '')
  if (!input.fullName.trim()) problems.fullName = 'missing'
  if (input.sex !== 'female' && input.sex !== 'male') problems.sex = 'missing'
  if (!age) problems.age = 'missing'
  else if (!/^\d+$/.test(age) || Number(age) > 120) problems.age = 'invalid'
  return problems
}
