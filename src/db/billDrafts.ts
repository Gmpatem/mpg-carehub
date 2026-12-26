import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeDraftsChanges } from '@/db/database'
import { billDraftSums, type BillDraftLine } from '@/rules/billDraft'

/** Patient, walk-in or emergency of a bill that is not saved yet. */
export interface PendingVisitMeta {
  patient_id: string | null
  is_walk_in: boolean
  buyer_name: string | null
  is_emergency: boolean
  opened_at?: string
}

export function billDraftScreen(visitId: string): string {
  return `bill:${visitId}`
}

/** An unfinished new bill of this person for the same patient, if any. */
export async function findUnsavedBillOfPatient(
  code: string,
  staffId: string,
  patientId: string,
): Promise<string | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const drafts = await db.drafts.where('staff_id').equals(staffId).toArray()
  const found = drafts.find(
    (d) =>
      d.screen.startsWith('bill:') &&
      (d.data.pendingVisit as PendingVisitMeta | undefined)?.patient_id ===
        patientId,
  )
  return found ? found.screen.slice('bill:'.length) : null
}

export interface UnfinishedBillDraftInfo {
  draftKey: string
  visitId: string
  itemCount: number
  /** Priced rows added up. */
  total: number
  label: string
  isWalkIn: boolean
  updatedAt: string
}

export function useUnfinishedBillDrafts(
  code: string,
  staffId: string | null | undefined,
): UnfinishedBillDraftInfo[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(staffId)
  const [draftTick, setDraftTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeDraftsChanges(normalized, () => {
      setDraftTick((t) => t + 1)
    })
  }, [normalized, valid])

  const result = useLiveQuery(async () => {
    if (!valid || !staffId) return []
    const db = getHospitalDb(normalized)
    const drafts = await db.drafts.where('staff_id').equals(staffId).toArray()
    const billDrafts = drafts.filter((d) => d.screen.startsWith('bill:'))
    const infos: UnfinishedBillDraftInfo[] = []
    for (const d of billDrafts) {
      const items = Array.isArray(d.data.items) ? d.data.items : []
      if (items.length === 0) continue
      const visitId = d.screen.slice('bill:'.length)
      const visit = await db.visits.get(visitId)
      const pendingMeta = d.data.pendingVisit as
        | {
            patient_id?: string | null
            is_walk_in?: boolean
            buyer_name?: string | null
          }
        | undefined
      const isWalkIn = Boolean(visit?.is_walk_in ?? pendingMeta?.is_walk_in)
      let label = visit?.visit_number ?? ''
      if (isWalkIn) {
        label =
          (typeof d.data.buyerName === 'string' && d.data.buyerName.trim()) ||
          visit?.buyer_name?.trim() ||
          pendingMeta?.buyer_name?.trim() ||
          ''
      } else {
        const ptId = visit?.patient_id ?? pendingMeta?.patient_id ?? null
        if (ptId) {
          const pt = await db.patients.get(ptId)
          if (pt) label = pt.full_name
        }
      }
      infos.push({
        draftKey: d.key,
        visitId,
        itemCount: items.length,
        total: billDraftSums(items as BillDraftLine[]).total,
        label,
        isWalkIn,
        updatedAt: d.updated_at,
      })
    }
    infos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return infos
  }, [normalized, valid, staffId, draftTick])

  return result ?? []
}
