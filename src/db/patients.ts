import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import {
  getHospitalDb,
  type CareHubDatabase,
  subscribeHospitalDbChanges,
  subscribePatientsChanges,
} from '@/db/database'
import { loadRoomSoFar, withRoomSoFar } from '@/db/roomSoFar'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import type {
  BedStayRecord,
  BillItemRecord,
  PatientRecord,
  PaymentRecord,
  ReservedNumbersState,
  VisitRecord,
} from '@/db/types'
import {
  buildPatientSearchTokens,
  comparePatientOrderNewestFirst,
  computeVisitTotals,
  formatPatientNumber,
  isPotentialDuplicatePatient,
  normalizePatientSearchText,
  normalizePhoneDigits,
  tokenizePatientSearchQuery,
  type VisitTotalsSummary,
} from '@/rules/patients'

export const PATIENTS_PAGE_SIZE = 50
export const PATIENT_SEARCH_LIMIT = 20

export interface PatientListRow {
  id: string
  patient: PatientRecord
  lastVisitAt: string | null
  balance: number | null
  isPending: boolean
  isRejected: boolean
}

export interface PatientsListSnapshot {
  rows: readonly PatientListRow[]
  totalCount: number
  hasMore: boolean
  /** The search these rows answer. */
  resolvedQuery: string
}

function intersectPrimaryKeySets(lists: readonly string[][]): string[] {
  if (lists.length === 0) return []
  const sets = lists.map((list) => new Set(list))
  sets.sort((a, b) => a.size - b.size)
  const [smallest, ...rest] = sets
  const result: string[] = []
  for (const id of smallest) {
    if (rest.every((s) => s.has(id))) {
      result.push(id)
    }
  }
  return result
}

function extractExactNumberCandidates(cleanQuery: string): string[] {
  const m = /^(?:p-?)?(\d+)$/i.exec(cleanQuery.trim())
  if (!m) return []
  const rawDigits = m[1]
  const trimmed = rawDigits.replace(/^0+/, '') || '0'
  const seqNum = Number(trimmed)
  const candidates = new Set<string>([
    cleanQuery.trim().toUpperCase(),
    `P-${rawDigits}`,
    `P-${trimmed}`,
  ])
  if (Number.isSafeInteger(seqNum) && seqNum >= 1) {
    candidates.add(formatPatientNumber(seqNum))
  }
  return Array.from(candidates)
}

function buildSearchMatchComparator(
  exactIds: Set<string>,
  queryLower: string,
): (a: PatientRecord, b: PatientRecord) => number {
  return (a, b) => {
    const rank = (p: PatientRecord) => {
      if (exactIds.has(p.id)) return 0
      if (p.patient_number.toLowerCase().includes(queryLower)) return 1
      return 2
    }
    const ra = rank(a)
    const rb = rank(b)
    if (ra !== rb) return ra - rb
    return comparePatientOrderNewestFirst(a, b)
  }
}

async function resolveMatchedSetResult(
  db: ReturnType<typeof getHospitalDb>,
  matchedSet: Set<string>,
  exactRows: readonly PatientRecord[],
  exactIds: Set<string>,
  tokens: readonly string[],
  phoneDigits: string,
  hasLetters: boolean,
  limit: number,
  verifyThreshold: number,
  compareSearchMatches: (a: PatientRecord, b: PatientRecord) => number,
  recentKeysPromise?: Promise<string[]>,
): Promise<{
  patients: PatientRecord[]
  totalCount: number
  hasMore: boolean
}> {
  if (matchedSet.size === 0) {
    return { patients: [], totalCount: 0, hasMore: false }
  }
  if (matchedSet.size <= verifyThreshold) {
    const rows = (await db.patients.bulkGet(Array.from(matchedSet))).filter(
      (row): row is PatientRecord => Boolean(row),
    )
    const verified = rows.filter(
      (p) =>
        exactIds.has(p.id) ||
        matchesAllTokens(p, tokens, phoneDigits, hasLetters),
    )
    verified.sort(compareSearchMatches)
    return {
      patients: verified.slice(0, limit),
      totalCount: verified.length,
      hasMore: verified.length > limit,
    }
  }
  const patients = await pickNewestMatchingRows(
    db,
    matchedSet,
    exactRows,
    limit,
    compareSearchMatches,
    recentKeysPromise,
  )
  return {
    patients,
    totalCount: matchedSet.size,
    hasMore: matchedSet.size > limit,
  }
}

async function pickNewestMatchingRows(
  db: ReturnType<typeof getHospitalDb>,
  matchedSet: Set<string>,
  exactRows: readonly PatientRecord[],
  limit: number,
  compareSearchMatches: (a: PatientRecord, b: PatientRecord) => number,
  recentKeysPromise?: Promise<string[]>,
): Promise<PatientRecord[]> {
  const exactIds = new Set(exactRows.map((r) => r.id))
  const remainingNeed = Math.max(0, limit - exactRows.length)
  if (remainingNeed === 0) {
    return exactRows.slice(0, limit)
  }

  const pickedIds: string[] = []
  const recentKeys = await (recentKeysPromise ??
    db.patients.orderBy('created_at').reverse().limit(500).primaryKeys())
  for (const id of recentKeys) {
    if (matchedSet.has(id) && !exactIds.has(id)) {
      pickedIds.push(id)
      if (pickedIds.length >= remainingNeed) break
    }
  }

  if (
    pickedIds.length < remainingNeed &&
    pickedIds.length >= Math.ceil(remainingNeed / 6)
  ) {
    pickedIds.length = 0
    const top3000 = await db.patients
      .orderBy('created_at')
      .reverse()
      .limit(3000)
      .primaryKeys()
    for (const id of top3000) {
      if (matchedSet.has(id) && !exactIds.has(id)) {
        pickedIds.push(id)
        if (pickedIds.length >= remainingNeed) break
      }
    }
  }

  if (pickedIds.length < remainingNeed) {
    if (matchedSet.size <= 300) {
      const candidateIds = Array.from(matchedSet).filter(
        (id) => !exactIds.has(id),
      )
      const allMatchedRows = (await db.patients.bulkGet(candidateIds)).filter(
        (row): row is PatientRecord => Boolean(row),
      )
      const combined = [...exactRows, ...allMatchedRows]
      combined.sort(compareSearchMatches)
      return combined.slice(0, limit)
    }

    pickedIds.length = 0
    const allAscIds = await db.patients.orderBy('created_at').primaryKeys()
    for (
      let i = allAscIds.length - 1;
      i >= 0 && pickedIds.length < remainingNeed;
      i -= 1
    ) {
      const id = allAscIds[i]
      if (matchedSet.has(id) && !exactIds.has(id)) {
        pickedIds.push(id)
      }
    }
  }

  const tailRows =
    pickedIds.length > 0
      ? (await db.patients.bulkGet(pickedIds)).filter(
          (row): row is PatientRecord => Boolean(row),
        )
      : []
  const combined = [...exactRows, ...tailRows]
  combined.sort(compareSearchMatches)
  return combined.slice(0, limit)
}

function matchesAllTokens(
  patient: PatientRecord,
  tokens: readonly string[],
  phoneDigits: string,
  hasLetters: boolean,
): boolean {
  const haystack = patient.search_tokens ?? []
  if (!hasLetters && phoneDigits.length >= 4) {
    return haystack.some((tok) => tok.startsWith(phoneDigits))
  }
  if (tokens.length === 0) return true
  return tokens.every((qt) => haystack.some((ht) => ht.startsWith(qt)))
}

const activeReindexByHospital = new Map<string, Promise<void>>()

export function reindexPatientSearchTokensIfPending(
  code: string,
): Promise<void> {
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return Promise.resolve()
  const existing = activeReindexByHospital.get(normalized)
  if (existing) return existing

  const task = (async () => {
    const db = getHospitalDb(normalized)
    const flag = await db.device_settings.get('search_reindex_v4_pending')
    if (!flag?.value) return

    let offset = 0
    const chunkSize = 200
    while (true) {
      const batch = await db.patients.offset(offset).limit(chunkSize).toArray()
      if (batch.length === 0) break
      const changed: PatientRecord[] = []
      for (const patient of batch) {
        const nextTokens = buildPatientSearchTokens(patient)
        const prev = patient.search_tokens ?? []
        if (
          prev.length !== nextTokens.length ||
          prev.some((tok, idx) => tok !== nextTokens[idx])
        ) {
          changed.push({ ...patient, search_tokens: nextTokens })
        }
      }
      if (changed.length > 0) {
        await db.patients.bulkPut(changed)
      }
      offset += batch.length
      if (batch.length < chunkSize) break
      await new Promise((resolve) => globalThis.setTimeout(resolve, 0))
    }
    await db.device_settings.delete('search_reindex_v4_pending')
  })().finally(() => {
    activeReindexByHospital.delete(normalized)
  })

  activeReindexByHospital.set(normalized, task)
  return task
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
  const summaryCacheRef = useRef<
    Map<string, { lastVisitAt: string | null; balance: number }>
  >(new Map())

  useEffect(() => {
    if (!valid) return
    void reindexPatientSearchTokensIfPending(normalized)
    void backfillVisitTotalsIfPending(normalized)
    const bump = () => setRemoteTick((prev) => prev + 1)
    const unsubRemote = subscribeHospitalDbChanges(normalized, bump)
    const unsubLocal = subscribePatientsChanges(normalized, bump)
    return () => {
      unsubRemote()
      unsubLocal()
    }
  }, [normalized, valid])

  const [baseSnapshot, setBaseSnapshot] = useState<
    | {
        patients: PatientRecord[]
        markById: Map<string, 'waiting' | 'rejected'>
        hasMore: boolean
        totalCount: number
        resolvedQuery: string
      }
    | undefined
  >(undefined)

  useEffect(() => {
    if (!valid) {
      setBaseSnapshot({
        patients: [],
        markById: new Map(),
        hasMore: false,
        totalCount: 0,
        resolvedQuery: query,
      })
      return
    }
    let cancelled = false
    const run = async () => {
      const db = getHospitalDb(normalized)
      const cleanQuery = query.trim()

      let patients: PatientRecord[] = []
      let hasMore = false
      let totalCount: number | null = null

      const pendingMarksPromise = db.pending_marks
        .where('table')
        .equals('patients')
        .limit(150)
        .toArray()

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
        const { tokens, phoneDigits } = tokenizePatientSearchQuery(cleanQuery)
        const hasLetters = /[a-z]/i.test(normalizePatientSearchText(cleanQuery))
        const prefixes =
          !hasLetters && phoneDigits.length >= 4
            ? [phoneDigits]
            : Array.from(new Set(tokens))
        const exactCandidates = extractExactNumberCandidates(cleanQuery)
        const exactRowsPromise =
          exactCandidates.length > 0
            ? db.patients
                .where('patient_number')
                .anyOf(exactCandidates)
                .toArray()
            : Promise.resolve([] as PatientRecord[])
        const queryLower = cleanQuery.toLowerCase()

        if (prefixes.length === 0) {
          const exactRows = await exactRowsPromise
          const exactIds = new Set(exactRows.map((r) => r.id))
          const compareSearchMatches = buildSearchMatchComparator(
            exactIds,
            queryLower,
          )
          patients = [...exactRows].sort(compareSearchMatches).slice(0, limit)
          totalCount = exactRows.length
          hasMore = exactRows.length > limit
        } else if (prefixes.length === 1) {
          const [exactRows, keys, recentKeys] = await Promise.all([
            exactRowsPromise,
            db.patients
              .where('search_tokens')
              .startsWith(prefixes[0])
              .primaryKeys(),
            db.patients
              .orderBy('created_at')
              .reverse()
              .limit(500)
              .primaryKeys(),
          ])
          const exactIds = new Set(exactRows.map((r) => r.id))
          const compareSearchMatches = buildSearchMatchComparator(
            exactIds,
            queryLower,
          )
          const matchedSet = new Set(keys)
          for (const row of exactRows) {
            matchedSet.add(row.id)
          }
          const resolved = await resolveMatchedSetResult(
            db,
            matchedSet,
            exactRows,
            exactIds,
            tokens,
            phoneDigits,
            hasLetters,
            limit,
            matchedSet.size <= 160 ? matchedSet.size : limit,
            compareSearchMatches,
            Promise.resolve(recentKeys),
          )
          patients = resolved.patients
          totalCount = resolved.totalCount
          hasMore = resolved.hasMore
        } else {
          const pairKey =
            prefixes.length === 2 &&
            hasLetters &&
            !/\d/.test(prefixes[0]) &&
            !/\d/.test(prefixes[1])
              ? `\u0001${prefixes[0]} ${prefixes[1]}`
              : null

          const pairReadLimit = Math.max(limit, 500)
          const pairRowsPromise = pairKey
            ? db.patients
                .where('search_tokens')
                .startsWith(pairKey)
                .limit(pairReadLimit + 1)
                .toArray()
            : Promise.resolve(null as PatientRecord[] | null)

          const [exactRows, pairRows] = await Promise.all([
            exactRowsPromise,
            pairRowsPromise,
          ])
          const exactIds = new Set(exactRows.map((r) => r.id))
          const compareSearchMatches = buildSearchMatchComparator(
            exactIds,
            queryLower,
          )

          if (
            pairRows &&
            pairRows.length > 0 &&
            pairRows.length <= pairReadLimit
          ) {
            const byId = new Map(
              [...pairRows, ...exactRows].map((p) => [p.id, p]),
            )
            const verified = [...byId.values()].filter(
              (p) =>
                exactIds.has(p.id) ||
                matchesAllTokens(p, tokens, phoneDigits, hasLetters),
            )
            verified.sort(compareSearchMatches)
            patients = verified.slice(0, limit)
            totalCount = verified.length
            hasMore = verified.length > limit
          } else if (pairKey && pairRows && pairRows.length > pairReadLimit) {
            const pairKeys = await db.patients
              .where('search_tokens')
              .startsWith(pairKey)
              .primaryKeys()
            const matchedSet = new Set(pairKeys)
            for (const row of exactRows) matchedSet.add(row.id)
            const resolved = await resolveMatchedSetResult(
              db,
              matchedSet,
              exactRows,
              exactIds,
              tokens,
              phoneDigits,
              hasLetters,
              limit,
              limit,
              compareSearchMatches,
            )
            patients = resolved.patients
            totalCount = resolved.totalCount
            hasMore = resolved.hasMore
          } else {
            const multiLimit = 600
            const limitedPerToken = await Promise.all(
              prefixes.map((tok) =>
                db.patients
                  .where('search_tokens')
                  .startsWith(tok)
                  .limit(multiLimit)
                  .primaryKeys(),
              ),
            )

            if (limitedPerToken.some((list) => list.length === 0)) {
              patients = [...exactRows]
                .sort(compareSearchMatches)
                .slice(0, limit)
              totalCount = exactRows.length
              hasMore = exactRows.length > limit
            } else {
              let smallestIdx = -1
              let smallestLen = multiLimit
              for (let i = 0; i < limitedPerToken.length; i += 1) {
                if (limitedPerToken[i].length < smallestLen) {
                  smallestLen = limitedPerToken[i].length
                  smallestIdx = i
                }
              }

              if (smallestIdx !== -1) {
                const candidateSet = new Set(limitedPerToken[smallestIdx])
                for (const row of exactRows) candidateSet.add(row.id)
                const resolved = await resolveMatchedSetResult(
                  db,
                  candidateSet,
                  exactRows,
                  exactIds,
                  tokens,
                  phoneDigits,
                  hasLetters,
                  limit,
                  candidateSet.size + 1,
                  compareSearchMatches,
                )
                patients = resolved.patients
                totalCount = resolved.totalCount
                hasMore = resolved.hasMore
              } else {
                const perTokenIds = await Promise.all(
                  prefixes.map((tok) =>
                    db.patients
                      .where('search_tokens')
                      .startsWith(tok)
                      .primaryKeys(),
                  ),
                )
                const matchedSet = new Set(intersectPrimaryKeySets(perTokenIds))
                for (const row of exactRows) matchedSet.add(row.id)
                const resolved = await resolveMatchedSetResult(
                  db,
                  matchedSet,
                  exactRows,
                  exactIds,
                  tokens,
                  phoneDigits,
                  hasLetters,
                  limit,
                  500,
                  compareSearchMatches,
                )
                patients = resolved.patients
                totalCount = resolved.totalCount
                hasMore = resolved.hasMore
              }
            }
          }
        }
      }

      if (patients.length === 0) {
        if (!cancelled) {
          setBaseSnapshot({
            patients: [] as PatientRecord[],
            markById: new Map<string, 'waiting' | 'rejected'>(),
            hasMore,
            totalCount: totalCount ?? lastTotalCountRef.current,
            resolvedQuery: query,
          })
        }
        return
      }

      const patientIds = patients.map((p) => p.id)
      const preloadedMarks = await pendingMarksPromise
      const marks =
        preloadedMarks.length < 150
          ? preloadedMarks
          : await db.pending_marks.bulkGet(
              patientIds.map((id) => `patients:${id}`),
            )
      const markById = new Map<string, 'waiting' | 'rejected'>()
      const patientIdSet = new Set(patientIds)
      for (const m of marks) {
        if (m && patientIdSet.has(m.record_id)) {
          markById.set(m.record_id, m.status)
        }
      }

      if (!cancelled) {
        setBaseSnapshot({
          patients,
          markById,
          hasMore,
          totalCount:
            totalCount ?? Math.max(lastTotalCountRef.current, patients.length),
          resolvedQuery: query,
        })
      }
    }
    const db = getHospitalDb(normalized)
    // Keep patient rows and their pending marks in one consistent read snapshot.
    // This also avoids opening a transaction for every step of a search.
    void db.transaction('r', db.patients, db.pending_marks, run)
    return () => {
      cancelled = true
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
    }, 450)
    return () => {
      globalThis.clearTimeout(timer)
    }
  }, [patientIdsKey])

  const summaryIdsKey =
    baseSnapshot?.resolvedQuery === query && patientIdsKey === settledIdsKey
      ? settledIdsKey
      : ''

  const summaries = useLiveQuery(async () => {
    if (!valid || !summaryIdsKey) {
      return {
        key: '',
        balanceByPatient: new Map<string, number>(),
        lastVisitByPatient: new Map<string, string>(),
      }
    }
    const db = getHospitalDb(normalized)
    const ids = summaryIdsKey.split(',').filter(Boolean)
    if (ids.length === 0) {
      return {
        key: summaryIdsKey,
        balanceByPatient: new Map<string, number>(),
        lastVisitByPatient: new Map<string, string>(),
      }
    }

    const visits = await db.visits.where('patient_id').anyOf(ids).toArray()
    const visitIds = visits.map((v) => v.id)
    const totalsRows =
      visitIds.length > 0 ? await db.visit_totals.bulkGet(visitIds) : []
    const missingIds = visitIds.filter((_, idx) => !totalsRows[idx])
    const totalsMap = new Map<string, VisitTotalsSummary>()
    for (const row of totalsRows) {
      if (row) totalsMap.set(row.visit_id, row)
    }

    if (missingIds.length > 0) {
      const [billItems, payments] = await Promise.all([
        db.bill_items.where('visit_id').anyOf(missingIds).toArray(),
        db.payments.where('visit_id').anyOf(missingIds).toArray(),
      ])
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
      for (const vid of missingIds) {
        totalsMap.set(
          vid,
          computeVisitTotals(
            itemsByVisit.get(vid) ?? [],
            paymentsByVisit.get(vid) ?? [],
          ),
        )
      }
    }

    const roomSoFar = await loadRoomSoFar(db, visits)
    const balanceByPatient = new Map<string, number>()
    const lastVisitByPatient = new Map<string, string>()

    for (const v of visits) {
      if (!v.patient_id) continue
      const prevLast = lastVisitByPatient.get(v.patient_id)
      if (!prevLast || v.opened_at > prevLast) {
        lastVisitByPatient.set(v.patient_id, v.opened_at)
      }
      const summary = totalsMap.get(v.id)
      if (summary) {
        balanceByPatient.set(
          v.patient_id,
          (balanceByPatient.get(v.patient_id) ?? 0) +
            withRoomSoFar(summary, roomSoFar.get(v.id)).balance,
        )
      }
    }

    return { key: summaryIdsKey, balanceByPatient, lastVisitByPatient }
  }, [normalized, valid, summaryIdsKey, remoteTick])

  const activeSummaries =
    summaries && summaries.key === patientIdsKey ? summaries : null

  useEffect(() => {
    if (!summaries || !summaries.key) return
    for (const id of summaries.key.split(',')) {
      if (!id) continue
      summaryCacheRef.current.set(id, {
        lastVisitAt: summaries.lastVisitByPatient.get(id) ?? null,
        balance: summaries.balanceByPatient.get(id) ?? 0,
      })
    }
  }, [summaries])

  return useMemo(() => {
    if (!baseSnapshot) return undefined
    const rows: PatientListRow[] = baseSnapshot.patients.map((patient) => {
      const status = baseSnapshot.markById.get(patient.id)
      const cached = summaryCacheRef.current.get(patient.id)
      const lastVisitAt = activeSummaries
        ? (activeSummaries.lastVisitByPatient.get(patient.id) ?? null)
        : cached
          ? cached.lastVisitAt
          : null
      const balance = activeSummaries
        ? (activeSummaries.balanceByPatient.get(patient.id) ?? 0)
        : cached
          ? cached.balance
          : null
      return {
        id: patient.id,
        patient,
        lastVisitAt,
        balance,
        isPending: status === 'waiting',
        isRejected: status === 'rejected',
      }
    })

    return {
      rows,
      totalCount: baseSnapshot.totalCount,
      hasMore: baseSnapshot.hasMore,
      resolvedQuery: baseSnapshot.resolvedQuery,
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

  const words = Array.from(
    new Set(
      normalizePatientSearchText(fullName)
        .split(/[\s\-',./]+/)
        .filter(Boolean),
    ),
  )
  const phoneDigits = normalizePhoneDigits(phone)

  const matchCounts = new Map<string, number>()
  if (words.length >= 2) {
    const perWordIds = await Promise.all(
      words.map((w) =>
        db.patients.where('search_tokens').equals(w).primaryKeys(),
      ),
    )
    for (const list of perWordIds) {
      for (const id of new Set(list)) {
        matchCounts.set(id, (matchCounts.get(id) ?? 0) + 1)
      }
    }
  }

  const candidateIds = new Set<string>()
  const nameMatchedIds = Array.from(matchCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 300)
  for (const [id] of nameMatchedIds) {
    candidateIds.add(id)
  }

  if (phoneDigits.length >= 6) {
    const phoneIds = await db.patients
      .where('search_tokens')
      .equals(phoneDigits)
      .primaryKeys()
    for (const id of phoneIds.slice(0, 20)) {
      candidateIds.add(id)
    }
  }

  if (candidateIds.size === 0) return []
  const candidates = (
    await db.patients.bulkGet(Array.from(candidateIds))
  ).filter((row): row is PatientRecord => Boolean(row))

  const matched = candidates
    .filter((c) =>
      isPotentialDuplicatePatient(c, { fullName, phone, excludeId }),
    )
    .slice(0, 5)

  if (matched.length === 0) return []

  const standing = await loadPatientStanding(
    db,
    matched.map((m) => m.id),
  )
  return matched.map((patient) => ({
    patient,
    lastVisitAt: standing.get(patient.id)?.lastVisitAt ?? null,
    balance: standing.get(patient.id)?.balance ?? 0,
  }))
}

/** Last visit and balance over all visits, for the few patients on screen. */
async function loadPatientStanding(
  db: CareHubDatabase,
  patientIds: readonly string[],
): Promise<Map<string, { lastVisitAt: string | null; balance: number }>> {
  const visits = await db.visits
    .where('patient_id')
    .anyOf([...patientIds])
    .toArray()
  const vIds = visits.map((v) => v.id)
  const totalsRows = vIds.length > 0 ? await db.visit_totals.bulkGet(vIds) : []
  const missingIds = vIds.filter((_, idx) => !totalsRows[idx])
  const totalsMap = new Map<string, VisitTotalsSummary>()
  for (const row of totalsRows) {
    if (row) totalsMap.set(row.visit_id, row)
  }
  if (missingIds.length > 0) {
    const [items, pays] = await Promise.all([
      db.bill_items.where('visit_id').anyOf(missingIds).toArray(),
      db.payments.where('visit_id').anyOf(missingIds).toArray(),
    ])
    for (const vid of missingIds) {
      totalsMap.set(
        vid,
        computeVisitTotals(
          items.filter((it) => it.visit_id === vid),
          pays.filter((pa) => pa.visit_id === vid),
        ),
      )
    }
  }

  const roomSoFar = await loadRoomSoFar(db, visits)
  const result = new Map<
    string,
    { lastVisitAt: string | null; balance: number }
  >()
  for (const v of visits) {
    if (!v.patient_id) continue
    const entry = result.get(v.patient_id) ?? { lastVisitAt: null, balance: 0 }
    if (!entry.lastVisitAt || v.opened_at > entry.lastVisitAt) {
      entry.lastVisitAt = v.opened_at
    }
    const summary = totalsMap.get(v.id)
    if (summary) {
      entry.balance += withRoomSoFar(summary, roomSoFar.get(v.id)).balance
    }
    result.set(v.patient_id, entry)
  }
  return result
}

export interface PatientChoice {
  patient: PatientRecord
  balance: number
}

/**
 * Patients to choose from in a pop-up: the newest while nothing is typed, the
 * matches afterwards. Unknown patients are left out.
 */
export function usePatientChoices(
  code: string,
  rawQuery: string,
  limit: number,
  excludeId?: string | null,
): { choices: PatientChoice[] | undefined; resolvedQuery: string } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const query = rawQuery.trim()
  // The last answer stays until the next one is there, so the list never
  // blinks; the query it answers goes along with it.
  const found = useLiveQuery(async (): Promise<{
    choices: PatientChoice[]
    resolvedQuery: string
  }> => {
    if (!valid) return { choices: [], resolvedQuery: query }
    const db = getHospitalDb(normalized)
    const wanted = (p: PatientRecord) =>
      !p.is_unknown_patient && p.id !== excludeId
    const patients = query
      ? (await searchPatients(normalized, query, limit + 1)).filter(wanted)
      : await db.patients
          .orderBy('created_at')
          .reverse()
          .filter(wanted)
          .limit(limit)
          .toArray()
    const shown = patients.slice(0, limit)
    const standing = await loadPatientStanding(
      db,
      shown.map((p) => p.id),
    )
    return {
      choices: shown.map((patient) => ({
        patient,
        balance: standing.get(patient.id)?.balance ?? 0,
      })),
      resolvedQuery: query,
    }
  }, [normalized, valid, query, limit, excludeId])
  return found ?? { choices: undefined, resolvedQuery: '' }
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

export async function searchPatients(
  code: string,
  rawQuery: string,
  limit = PATIENT_SEARCH_LIMIT,
): Promise<PatientRecord[]> {
  const normalized = normalizeHospitalCode(code)
  const cleanQuery = rawQuery.trim()
  if (!isValidHospitalCode(normalized) || !cleanQuery) return []
  const db = getHospitalDb(normalized)
  const queryLower = normalizePatientSearchText(cleanQuery)
  const { tokens, phoneDigits } = tokenizePatientSearchQuery(cleanQuery)
  const hasLetters = /[a-z]/i.test(queryLower)
  const exactCandidates = extractExactNumberCandidates(cleanQuery)

  const exactRows =
    exactCandidates.length > 0
      ? await db.patients
          .where('patient_number')
          .anyOf(exactCandidates)
          .toArray()
      : []
  const exactIds = new Set(exactRows.map((r) => r.id))
  const keyLists: string[][] = []

  if (!hasLetters && phoneDigits.length >= 4) {
    const phoneIds = (await db.patients
      .where('search_tokens')
      .startsWith(phoneDigits)
      .primaryKeys()) as string[]
    keyLists.push(phoneIds)
  } else if (tokens.length > 0) {
    const perToken = await Promise.all(
      tokens.map(
        (tok) =>
          db.patients
            .where('search_tokens')
            .startsWith(tok)
            .primaryKeys() as Promise<string[]>,
      ),
    )
    keyLists.push(...perToken)
  }

  const intersected =
    keyLists.length > 0 ? intersectPrimaryKeySets(keyLists) : []
  const matchedSet = new Set<string>(intersected)
  for (const id of exactIds) matchedSet.add(id)

  const res = await resolveMatchedSetResult(
    db,
    matchedSet,
    exactRows,
    exactIds,
    tokens,
    phoneDigits,
    hasLetters,
    limit,
    250,
    buildSearchMatchComparator(exactIds, queryLower),
  )
  return res.patients
}

export async function getPatientById(
  code: string,
  patientId: string,
): Promise<PatientRecord | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  return (await db.patients.get(patientId)) ?? null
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
    const [totalsRows, rawPayments, bedStays] =
      vIds.length > 0
        ? await Promise.all([
            db.visit_totals.bulkGet(vIds),
            db.payments.where('visit_id').anyOf(vIds).toArray(),
            db.bed_stays.where('visit_id').anyOf(vIds).toArray(),
          ])
        : [[], [], []]

    const missingIds = vIds.filter((_, idx) => !totalsRows[idx])
    const fallbackItems =
      missingIds.length > 0
        ? await db.bill_items.where('visit_id').anyOf(missingIds).toArray()
        : []

    const roomSoFar = await loadRoomSoFar(db, visits)
    const visitRows: PatientDetailVisitRow[] = []
    let totalOwed = 0
    let unpaidVisitCount = 0
    for (let i = 0; i < visits.length; i += 1) {
      const v = visits[i]
      const cached = totalsRows[i]
      const saved = cached
        ? {
            total: cached.total,
            paid: cached.paid,
            balance: cached.balance,
            status: cached.status,
          }
        : computeVisitTotals(
            fallbackItems.filter((it) => it.visit_id === v.id),
            rawPayments.filter((p) => p.visit_id === v.id),
          )
      const summary = withRoomSoFar(saved, roomSoFar.get(v.id))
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
