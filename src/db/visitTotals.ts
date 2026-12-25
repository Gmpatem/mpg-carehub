import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { type CareHubDatabase, getHospitalDb } from '@/db/database'
import type {
  BillItemRecord,
  PaymentRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { computeVisitSummaryRecord } from '@/rules/cashier'

export async function recomputeVisitTotalsInTx(
  db: CareHubDatabase,
  visitIds: Iterable<string>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(visitIds)).filter(Boolean)
  if (uniqueIds.length === 0) return

  const visits = await db.visits.bulkGet(uniqueIds)
  const existingVisits = visits.filter((v): v is VisitRecord => Boolean(v))
  const missingIds = uniqueIds.filter((_, idx) => !visits[idx])

  if (missingIds.length > 0) {
    await db.visit_totals.bulkDelete(missingIds)
  }

  if (existingVisits.length === 0) return

  const existingIds = existingVisits.map((v) => v.id)
  const [billItems, payments] = await Promise.all([
    db.bill_items.where('visit_id').anyOf(existingIds).toArray(),
    db.payments.where('visit_id').anyOf(existingIds).toArray(),
  ])

  const itemsByVisit = new Map<string, BillItemRecord[]>()
  for (const item of billItems) {
    const list = itemsByVisit.get(item.visit_id)
    if (list) list.push(item)
    else itemsByVisit.set(item.visit_id, [item])
  }

  const paymentsByVisit = new Map<string, PaymentRecord[]>()
  for (const p of payments) {
    const list = paymentsByVisit.get(p.visit_id)
    if (list) list.push(p)
    else paymentsByVisit.set(p.visit_id, [p])
  }

  const toPut: VisitTotalsRecord[] = existingVisits.map((visit) => {
    const summary = computeVisitSummaryRecord(
      visit,
      itemsByVisit.get(visit.id) ?? [],
      paymentsByVisit.get(visit.id) ?? [],
    )
    return {
      visit_id: visit.id,
      clinic_id: visit.clinic_id,
      patient_id: visit.patient_id,
      total: summary.total,
      paid: summary.paid,
      balance: summary.balance,
      status: summary.status,
      missing_prices: summary.missing_prices,
      last_activity_at: summary.last_activity_at,
    }
  })

  await db.visit_totals.bulkPut(toPut)
}

const activeRebuildByHospital = new Map<string, Promise<void>>()

export function backfillVisitTotalsIfPending(
  hospitalCode: string,
  chunkSize = 200,
): Promise<void> {
  const normalized = normalizeHospitalCode(hospitalCode)
  if (!isValidHospitalCode(normalized)) return Promise.resolve()
  const existing = activeRebuildByHospital.get(normalized)
  if (existing) return existing

  const task = (async () => {
    const db = getHospitalDb(normalized)
    const flag = await db.device_settings.get('visit_totals_rebuild_pending')
    if (!flag?.value) return

    let lastVisitId: string | null = null
    while (true) {
      const visits: VisitRecord[] =
        lastVisitId === null
          ? await db.visits.orderBy('id').limit(chunkSize).toArray()
          : await db.visits
              .where('id')
              .above(lastVisitId)
              .limit(chunkSize)
              .toArray()
      if (visits.length === 0) break
      lastVisitId = visits[visits.length - 1].id
      const ids = visits.map((v) => v.id)
      await db.transaction(
        'rw',
        [db.visits, db.bill_items, db.payments, db.visit_totals],
        async () => {
          await recomputeVisitTotalsInTx(db, ids)
        },
      )
      await new Promise((r) => globalThis.setTimeout(r, 0))
    }

    await db.device_settings.delete('visit_totals_rebuild_pending')
  })().finally(() => {
    activeRebuildByHospital.delete(normalized)
  })

  activeRebuildByHospital.set(normalized, task)
  return task
}
