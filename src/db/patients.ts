import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type {
  BedStayRecord,
  BillItemRecord,
  PatientRecord,
  PaymentRecord,
  ReservedNumbersState,
  VisitRecord,
} from '@/db/types'
import {
  comparePatientOrderNewestFirst,
  computeVisitTotals,
  formatPatientNumber,
  isPotentialDuplicatePatient,
  normalizePatientSearchText,
  normalizePhoneDigits,
  type VisitTotalsSummary,
} from '@/rules/patients'

export const PATIENTS_PAGE_SIZE = 50
export const PATIENT_SEARCH_LIMIT = 20

export interface PatientListRow {
  id: string
  patient: PatientRecord
  lastVisitAt: string | null
  balance: number
  isPending: boolean
  isRejected: boolean
}

export interface PatientsListSnapshot {
  rows: readonly PatientListRow[]
  totalCount: number
  hasMore: boolean
}

function tokenizeQuery(query: string): {
  tokens: string[]
  phoneDigits: string
} {
  const norm = normalizePatientSearchText(query)
  const tokens = norm.split(/[\s\-',./]+/).filter(Boolean)
  const phoneDigits = normalizePhoneDigits(query)
  return { tokens, phoneDigits }
}

function matchesAllTokens(
  patient: PatientRecord,
  tokens: readonly string[],
  phoneDigits: string,
): boolean {
  const haystack = patient.search_tokens ?? []
  if (tokens.length === 0) return true
  if (
    phoneDigits.length >= 4 &&
    haystack.some((tok) => tok.startsWith(phoneDigits))
  ) {
    return true
  }
  return tokens.every((qt) => haystack.some((ht) => ht.startsWith(qt)))
}

export function usePatientsPageList(
  code: string,
  query: string,
  limit: number = PATIENTS_PAGE_SIZE,
): PatientsListSnapshot | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const [remoteTick, setRemoteTick] = useState(0)
  const lastTotalCountRef = useRef<number>(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  const baseSnapshot = useLiveQuery(async () => {
    if (!valid) {
      return {
        patients: [] as PatientRecord[],
        markById: new Map<string, 'waiting' | 'rejected'>(),
        hasMore: false,
        totalCount: 0,
      }
    }
    const db = getHospitalDb(normalized)
    const cleanQuery = query.trim()

    let patients: PatientRecord[] = []
    let hasMore = false
    let totalCount: number | null = null

    if (!cleanQuery) {
      const [cnt, fetched] = await Promise.all([
        db.patients.count(),
        db.patients
          .orderBy('created_at')
          .reverse()
          .limit(limit + 1)
          .toArray(),
      ])
      lastTotalCountRef.current = cnt
      totalCount = cnt
      hasMore = fetched.length > limit
      patients = hasMore ? fetched.slice(0, limit) : fetched
      patients.sort(comparePatientOrderNewestFirst)
    } else {
      const { tokens, phoneDigits } = tokenizeQuery(cleanQuery)
      const singleTokenOnly =
        tokens.length <= 1 &&
        (phoneDigits.length < 4 || phoneDigits === tokens[0])
      const scanLimit = singleTokenOnly ? 48 : 160
      const candidatesMap = new Map<string, PatientRecord>()

      const primary = tokens[0]
      if (primary) {
        const byPrimary = await db.patients
          .where('search_tokens')
          .startsWith(primary)
          .limit(scanLimit)
          .toArray()
        for (const p of byPrimary) candidatesMap.set(p.id, p)
      }
      if (phoneDigits.length >= 4 && phoneDigits !== primary) {
        const byPhone = await db.patients
          .where('search_tokens')
          .startsWith(phoneDigits)
          .limit(80)
          .toArray()
        for (const p of byPhone) candidatesMap.set(p.id, p)
      }

      const matched = Array.from(candidatesMap.values()).filter((p) =>
        matchesAllTokens(p, tokens, phoneDigits),
      )
      matched.sort((a, b) => {
        const numMatchA = a.patient_number
          .toLowerCase()
          .includes(cleanQuery.toLowerCase())
          ? 0
          : 1
        const numMatchB = b.patient_number
          .toLowerCase()
          .includes(cleanQuery.toLowerCase())
          ? 0
          : 1
        if (numMatchA !== numMatchB) return numMatchA - numMatchB
        return comparePatientOrderNewestFirst(a, b)
      })
      patients = matched.slice(0, PATIENT_SEARCH_LIMIT)
      hasMore = false
    }

    if (patients.length === 0) {
      return {
        patients: [] as PatientRecord[],
        markById: new Map<string, 'waiting' | 'rejected'>(),
        hasMore,
        totalCount: totalCount ?? lastTotalCountRef.current,
      }
    }

    const patientIds = patients.map((p) => p.id)
    const marks = await db.pending_marks.bulkGet(
      patientIds.map((id) => `patients:${id}`),
    )
    const markById = new Map<string, 'waiting' | 'rejected'>()
    for (const m of marks) {
      if (m) markById.set(m.record_id, m.status)
    }

    return {
      patients,
      markById,
      hasMore,
      totalCount:
        totalCount ?? Math.max(lastTotalCountRef.current, patients.length),
    }
  }, [normalized, valid, query, limit, remoteTick])

  const patientIdsKey = baseSnapshot
    ? baseSnapshot.patients.map((p) => p.id).join(',')
    : ''
  const [settledIdsKey, setSettledIdsKey] = useState('')

  useEffect(() => {
    if (!patientIdsKey) {
      setSettledIdsKey('')
      return
    }
    const timer = globalThis.setTimeout(() => {
      setSettledIdsKey(patientIdsKey)
    }, 250)
    return () => {
      globalThis.clearTimeout(timer)
    }
  }, [patientIdsKey])

  const summaries = useLiveQuery(async () => {
    if (!valid || !settledIdsKey) {
      return {
        key: '',
        balanceByPatient: new Map<string, number>(),
        lastVisitByPatient: new Map<string, string>(),
      }
    }
    const db = getHospitalDb(normalized)
    const ids = settledIdsKey.split(',').filter(Boolean)
    if (ids.length === 0) {
      return {
        key: settledIdsKey,
        balanceByPatient: new Map<string, number>(),
        lastVisitByPatient: new Map<string, string>(),
      }
    }

    const visits = await db.visits.where('patient_id').anyOf(ids).toArray()
    const visitIds = visits.map((v) => v.id)
    const [billItems, payments] =
      visitIds.length > 0
        ? await Promise.all([
            db.bill_items.where('visit_id').anyOf(visitIds).toArray(),
            db.payments.where('visit_id').anyOf(visitIds).toArray(),
          ])
        : [[], []]

    const itemsByVisit = new Map<string, BillItemRecord[]>()
    for (const item of billItems) {
      const list = itemsByVisit.get(item.visit_id) ?? []
      list.push(item)
      itemsByVisit.set(item.visit_id, list)
    }

    const paymentsByVisit = new Map<string, PaymentRecord[]>()
    for (const p of payments) {
      const list = paymentsByVisit.get(p.visit_id) ?? []
      list.push(p)
      paymentsByVisit.set(p.visit_id, list)
    }

    const balanceByPatient = new Map<string, number>()
    const lastVisitByPatient = new Map<string, string>()

    for (const v of visits) {
      if (!v.patient_id) continue
      const prevLast = lastVisitByPatient.get(v.patient_id)
      if (!prevLast || v.opened_at > prevLast) {
        lastVisitByPatient.set(v.patient_id, v.opened_at)
      }
      const summary = computeVisitTotals(
        itemsByVisit.get(v.id) ?? [],
        paymentsByVisit.get(v.id) ?? [],
      )
      balanceByPatient.set(
        v.patient_id,
        (balanceByPatient.get(v.patient_id) ?? 0) + summary.balance,
      )
    }

    return { key: settledIdsKey, balanceByPatient, lastVisitByPatient }
  }, [normalized, valid, settledIdsKey, remoteTick])

  const activeSummaries =
    summaries && summaries.key === patientIdsKey ? summaries : null

  return useMemo(() => {
    if (!baseSnapshot) return undefined
    const rows: PatientListRow[] = baseSnapshot.patients.map((patient) => {
      const status = baseSnapshot.markById.get(patient.id)
      return {
        id: patient.id,
        patient,
        lastVisitAt:
          activeSummaries?.lastVisitByPatient.get(patient.id) ?? null,
        balance: activeSummaries?.balanceByPatient.get(patient.id) ?? 0,
        isPending: status === 'waiting',
        isRejected: status === 'rejected',
      }
    })

    return {
      rows,
      totalCount: baseSnapshot.totalCount,
      hasMore: baseSnapshot.hasMore,
    }
  }, [baseSnapshot, activeSummaries])
}

export function useNextPatientNumberPreview(
  code: string,
): string | null | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) return null
    const db = getHospitalDb(normalized)
    const entry = await db.device_settings.get('reserved_numbers')
    const state = entry?.value as ReservedNumbersState | undefined
    const next = state?.patient?.[0]
    return typeof next === 'number' ? formatPatientNumber(next) : null
  }, [normalized, valid, remoteTick])
}

export interface DuplicateCandidateInfo {
  patient: PatientRecord
  lastVisitAt: string | null
  balance: number
}

export async function findDuplicateCandidates(
  code: string,
  fullName: string,
  phone: string,
  excludeId?: string,
): Promise<DuplicateCandidateInfo[]> {
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return []
  const db = getHospitalDb(normalized)

  const words = normalizePatientSearchText(fullName)
    .split(/[\s\-',./]+/)
    .filter((w) => w.length >= 2)
  const phoneDigits = normalizePhoneDigits(phone)

  const candidateMap = new Map<string, PatientRecord>()
  if (words.length > 0) {
    const firstWord = words[0]
    const byFirst = await db.patients
      .where('search_tokens')
      .startsWith(firstWord)
      .limit(40)
      .toArray()
    for (const p of byFirst) candidateMap.set(p.id, p)
    if (words.length > 1) {
      const secondWord = words[1]
      const bySecond = await db.patients
        .where('search_tokens')
        .startsWith(secondWord)
        .limit(40)
        .toArray()
      for (const p of bySecond) candidateMap.set(p.id, p)
    }
  }
  if (phoneDigits.length >= 6) {
    const byPhone = await db.patients
      .where('search_tokens')
      .equals(phoneDigits)
      .limit(10)
      .toArray()
    for (const p of byPhone) candidateMap.set(p.id, p)
  }

  const matched = Array.from(candidateMap.values())
    .filter((c) =>
      isPotentialDuplicatePatient(c, { fullName, phone, excludeId }),
    )
    .slice(0, 5)

  if (matched.length === 0) return []

  const pIds = matched.map((m) => m.id)
  const visits = await db.visits.where('patient_id').anyOf(pIds).toArray()
  const vIds = visits.map((v) => v.id)
  const [items, pays] =
    vIds.length > 0
      ? await Promise.all([
          db.bill_items.where('visit_id').anyOf(vIds).toArray(),
          db.payments.where('visit_id').anyOf(vIds).toArray(),
        ])
      : [[], []]

  return matched.map((patient) => {
    const pVisits = visits.filter((v) => v.patient_id === patient.id)
    let lastVisitAt: string | null = null
    let balance = 0
    for (const v of pVisits) {
      if (!lastVisitAt || v.opened_at > lastVisitAt) lastVisitAt = v.opened_at
      const summary = computeVisitTotals(
        items.filter((it) => it.visit_id === v.id),
        pays.filter((pa) => pa.visit_id === v.id),
      )
      balance += summary.balance
    }
    return { patient, lastVisitAt, balance }
  })
}

export async function findSharedPhonePatient(
  code: string,
  phone: string,
  excludePatientId?: string,
): Promise<boolean> {
  const digits = normalizePhoneDigits(phone)
  if (digits.length < 6) return false
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return false
  const db = getHospitalDb(normalized)
  const matches = await db.patients
    .where('search_tokens')
    .equals(digits)
    .limit(5)
    .toArray()
  return matches.some((m) => m.id !== excludePatientId)
}

export interface PatientDetailVisitRow {
  id: string
  visit: VisitRecord
  summary: VisitTotalsSummary
}

export interface PatientDetailPaymentRow {
  id: string
  payment: PaymentRecord
  cashierName: string
}

export interface PatientDetailSnapshot {
  patient: PatientRecord | null
  isPending: boolean
  isRejected: boolean
  visits: readonly PatientDetailVisitRow[]
  payments: readonly PatientDetailPaymentRow[]
  totalOwed: number
  unpaidVisitCount: number
  admittedBedLabel: string | null
  admittedRoomName: string | null
}

export function usePatientDetail(
  code: string,
  patientId: string,
): PatientDetailSnapshot | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(patientId)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) {
      return {
        patient: null,
        isPending: false,
        isRejected: false,
        visits: [],
        payments: [],
        totalOwed: 0,
        unpaidVisitCount: 0,
        admittedBedLabel: null,
        admittedRoomName: null,
      }
    }
    const db = getHospitalDb(normalized)
    const [patient, mark, visits] = await Promise.all([
      db.patients.get(patientId),
      db.pending_marks.get(`patients:${patientId}`),
      db.visits.where('patient_id').equals(patientId).toArray(),
    ])
    if (!patient) {
      return {
        patient: null,
        isPending: false,
        isRejected: false,
        visits: [],
        payments: [],
        totalOwed: 0,
        unpaidVisitCount: 0,
        admittedBedLabel: null,
        admittedRoomName: null,
      }
    }

    visits.sort((a, b) => b.opened_at.localeCompare(a.opened_at))
    const vIds = visits.map((v) => v.id)
    const [billItems, rawPayments, bedStays] =
      vIds.length > 0
        ? await Promise.all([
            db.bill_items.where('visit_id').anyOf(vIds).toArray(),
            db.payments.where('visit_id').anyOf(vIds).toArray(),
            db.bed_stays.where('visit_id').anyOf(vIds).toArray(),
          ])
        : [[], [], []]

    const visitRows: PatientDetailVisitRow[] = []
    let totalOwed = 0
    let unpaidVisitCount = 0
    for (const v of visits) {
      const summary = computeVisitTotals(
        billItems.filter((it) => it.visit_id === v.id),
        rawPayments.filter((p) => p.visit_id === v.id),
      )
      visitRows.push({ id: v.id, visit: v, summary })
      totalOwed += summary.balance
      if (summary.balance > 0) unpaidVisitCount += 1
    }

    rawPayments.sort((a, b) => {
      const ta = a.taken_at ?? a.created_at
      const tb = b.taken_at ?? b.created_at
      return tb.localeCompare(ta)
    })

    const staffIds = Array.from(
      new Set(rawPayments.map((p) => p.created_by).filter(Boolean)),
    )
    const staffRows =
      staffIds.length > 0 ? await db.staff.bulkGet(staffIds) : []
    const staffNameMap = new Map<string, string>()
    for (const s of staffRows) {
      if (s) staffNameMap.set(s.id, s.full_name)
    }

    const paymentRows: PatientDetailPaymentRow[] = rawPayments.map((p) => ({
      id: p.id,
      payment: p,
      cashierName: staffNameMap.get(p.created_by) ?? '',
    }))

    let admittedBedLabel: string | null = null
    let admittedRoomName: string | null = null
    const openAdmittedVisit = visits.find(
      (v) => v.admitted_at !== null && v.discharged_at === null,
    )
    if (openAdmittedVisit) {
      const activeStay: BedStayRecord | undefined = bedStays.find(
        (b) => b.visit_id === openAdmittedVisit.id && b.ended_at === null,
      )
      if (activeStay) {
        admittedBedLabel = activeStay.bed_label
        const roomSvc = await db.services.get(activeStay.room_service_id)
        admittedRoomName = roomSvc?.name ?? null
      }
    }

    return {
      patient,
      isPending: mark?.status === 'waiting',
      isRejected: mark?.status === 'rejected',
      visits: visitRows,
      payments: paymentRows,
      totalOwed,
      unpaidVisitCount,
      admittedBedLabel,
      admittedRoomName,
    }
  }, [normalized, valid, patientId, remoteTick])
}
