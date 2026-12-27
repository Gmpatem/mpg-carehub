import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, type CareHubDatabase } from '@/db/database'
import type { VisitRecord, VisitTotalsRecord } from '@/db/types'
import { isWalkInVisibleInLists } from '@/rules/cashier'

// The menu shows this count at once, so this file stays small and loads first.

export const HOUR_MS = 60 * 60 * 1000

/** Bills with drugs to give, and emergencies of the last 24 hours. */
export async function readOpenQueue(
  db: CareHubDatabase,
  clinicId: string,
  nowMs: number,
) {
  const cutoff24hIso = new Date(nowMs - 24 * HOUR_MS).toISOString()
  const visitById = new Map<string, VisitRecord>()
  // Read waiting bills strictly by drugs_to_give index + recent 24h emergencies
  const [waitingTotals, recentEmergencies] = await Promise.all([
    db.visit_totals
      .where('drugs_to_give')
      .above(0)
      .and((t) => t.clinic_id === clinicId)
      .toArray(),
    db.visits
      .where('opened_at')
      .aboveOrEqual(cutoff24hIso)
      .and((v) => v.clinic_id === clinicId && v.is_emergency)
      .toArray(),
  ])

  const mergedByVisitId = new Map<string, VisitTotalsRecord>()
  for (const t of waitingTotals) {
    mergedByVisitId.set(t.visit_id, t)
  }
  const missingEmIds = recentEmergencies
    .map((v) => v.id)
    .filter((id) => !mergedByVisitId.has(id))
  if (missingEmIds.length > 0) {
    const emTotals = await db.visit_totals.bulkGet(missingEmIds)
    for (let i = 0; i < missingEmIds.length; i++) {
      const v = recentEmergencies.find((x) => x.id === missingEmIds[i])!
      mergedByVisitId.set(
        v.id,
        emTotals[i] ?? {
          visit_id: v.id,
          clinic_id: v.clinic_id,
          patient_id: v.patient_id,
          total: 0,
          paid: 0,
          balance: 0,
          status: 'paid',
          missing_prices: 0,
          drugs_to_give: 0,
          last_activity_at: v.opened_at,
        },
      )
    }
  }

  const ids = Array.from(mergedByVisitId.keys())
  const visitsRaw = await db.visits.bulkGet(ids)
  for (const v of visitsRaw) {
    if (v) visitById.set(v.id, v)
  }
  const totals = Array.from(mergedByVisitId.values()).sort((a, b) =>
    b.last_activity_at.localeCompare(a.last_activity_at),
  )
  return { totals, visitById }
}

export function isInOpenQueue(
  visit: VisitRecord,
  totals: VisitTotalsRecord,
  nowMs: number,
): boolean {
  if (!isWalkInVisibleInLists(visit, totals.paid, new Date(nowMs))) return false
  const since = (hours: number) =>
    new Date(nowMs - hours * HOUR_MS).toISOString()
  if (visit.is_emergency && visit.opened_at >= since(24)) return true
  if ((totals.drugs_to_give ?? 0) <= 0) return false
  return (
    totals.last_activity_at >= since(7 * 24) ||
    Boolean(visit.admitted_at && !visit.discharged_at)
  )
}

/** How many bills the list of the pharmacy holds, for the menu. */
export function usePharmacyWaitingCount(
  code: string,
  clinicId: string,
  enabled: boolean,
): number {
  const normalized = normalizeHospitalCode(code)
  const valid = enabled && isValidHospitalCode(normalized) && Boolean(clinicId)
  const count = useLiveQuery(async () => {
    if (!valid) return 0
    const nowMs = Date.now()
    const { totals, visitById } = await readOpenQueue(
      getHospitalDb(normalized),
      clinicId,
      nowMs,
    )
    return totals.filter((t) => {
      const visit = visitById.get(t.visit_id)
      return visit && isInOpenQueue(visit, t, nowMs)
    }).length
  }, [normalized, valid, clinicId])
  return count ?? 0
}
