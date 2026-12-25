import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { type CareHubDatabase, getHospitalDb } from '@/db/database'
import type {
  BillItemRecord,
  DispenseRecord,
  PaymentRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { computeVisitSummaryRecord } from '@/rules/cashier'
import { computeVisitPaymentStatus } from '@/rules/patients'

const activeDirtyVisitsByHospital = new Map<string, Set<string>>()

export async function recomputeVisitTotalsInTx(
  db: CareHubDatabase,
  visitIds: Iterable<string>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(visitIds)).filter(Boolean)
  if (uniqueIds.length === 0) return

  const dirtySet = activeDirtyVisitsByHospital.get(db.hospitalCode)
  if (dirtySet) {
    for (const id of uniqueIds) dirtySet.add(id)
  }

  const visits = await db.visits.bulkGet(uniqueIds)
  const existingVisits = visits.filter((v): v is VisitRecord => Boolean(v))
  const missingIds = uniqueIds.filter((_, idx) => !visits[idx])

  if (missingIds.length > 0) {
    await db.visit_totals.bulkDelete(missingIds)
  }

  if (existingVisits.length === 0) return

  const existingIds = existingVisits.map((v) => v.id)
  const [billItems, payments, dispenses] = await Promise.all([
    db.bill_items.where('visit_id').anyOf(existingIds).toArray(),
    db.payments.where('visit_id').anyOf(existingIds).toArray(),
    db.dispenses.where('visit_id').anyOf(existingIds).toArray(),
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

  const dispensesByVisit = new Map<string, DispenseRecord[]>()
  for (const d of dispenses) {
    const list = dispensesByVisit.get(d.visit_id)
    if (list) list.push(d)
    else dispensesByVisit.set(d.visit_id, [d])
  }

  const toPut: VisitTotalsRecord[] = existingVisits.map((visit) => {
    const summary = computeVisitSummaryRecord(
      visit,
      itemsByVisit.get(visit.id) ?? [],
      paymentsByVisit.get(visit.id) ?? [],
      dispensesByVisit.get(visit.id) ?? [],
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
      drugs_to_give: summary.drugs_to_give,
      last_activity_at: summary.last_activity_at,
    }
  })

  await db.visit_totals.bulkPut(toPut)
}

interface VisitAgg {
  clinic_id: string
  patient_id: string | null
  total: number
  paid: number
  missing_prices: number
  drugs_to_give: number
  last_activity_at: string
  products: Map<string, number> // bill_item_id -> remaining smallest units to dispense
}

const DEFAULT_REBUILD_CHUNK_SIZE = 10_000
const DEFAULT_WRITE_CHUNK_SIZE = 5_000

const activeRebuildByHospital = new Map<string, Promise<void>>()

function yieldToEventLoop(): Promise<void> {
  return new Promise((r) => globalThis.setTimeout(r, 0))
}

export function backfillVisitTotalsIfPending(
  hospitalCode: string,
  chunkSize = DEFAULT_REBUILD_CHUNK_SIZE,
): Promise<void> {
  const normalized = normalizeHospitalCode(hospitalCode)
  if (!isValidHospitalCode(normalized)) return Promise.resolve()
  const existing = activeRebuildByHospital.get(normalized)
  if (existing) return existing

  const scanSize = Math.max(1, chunkSize)
  const writeSize = Math.min(DEFAULT_WRITE_CHUNK_SIZE, scanSize)

  const task = (async () => {
    const db = getHospitalDb(normalized)
    const flag = await db.device_settings.get('visit_totals_rebuild_pending')
    if (!flag?.value) return

    const dirtySet = new Set<string>()
    activeDirtyVisitsByHospital.set(normalized, dirtySet)

    const aggByVisit = new Map<string, VisitAgg>()

    // 1. Scan visits sequentially in table order
    let lastVisitId: string | null = null
    while (true) {
      const visits: VisitRecord[] =
        lastVisitId === null
          ? await db.visits.orderBy('id').limit(scanSize).toArray()
          : await db.visits
              .where('id')
              .above(lastVisitId)
              .limit(scanSize)
              .toArray()
      if (visits.length === 0) break
      lastVisitId = visits[visits.length - 1].id
      for (const v of visits) {
        aggByVisit.set(v.id, {
          clinic_id: v.clinic_id,
          patient_id: v.patient_id,
          total: 0,
          paid: 0,
          missing_prices: 0,
          drugs_to_give: 0,
          last_activity_at:
            v.created_at > v.opened_at ? v.created_at : v.opened_at,
          products: new Map(),
        })
      }
      await yieldToEventLoop()
    }

    // 2. Scan bill_items sequentially in table order and aggregate in memory
    let lastItemId: string | null = null
    while (true) {
      const items: BillItemRecord[] =
        lastItemId === null
          ? await db.bill_items.orderBy('id').limit(scanSize).toArray()
          : await db.bill_items
              .where('id')
              .above(lastItemId)
              .limit(scanSize)
              .toArray()
      if (items.length === 0) break
      lastItemId = items[items.length - 1].id
      for (const item of items) {
        const agg = aggByVisit.get(item.visit_id)
        if (!agg) continue
        if (item.cancelled_at === null) {
          if (item.unit_price === null || item.amount === null) {
            agg.missing_prices += 1
          } else {
            agg.total += item.amount
          }
          if (item.kind === 'product') {
            const size = Math.max(1, item.unit_size)
            if (item.takes_back_item_id) {
              const prev = agg.products.get(item.takes_back_item_id) ?? 0
              agg.products.set(
                item.takes_back_item_id,
                prev - Math.abs(item.quantity) * size,
              )
            } else {
              const prev = agg.products.get(item.id) ?? 0
              agg.products.set(
                item.id,
                prev + Math.max(0, item.quantity) * size,
              )
            }
          }
        }
        if (item.created_at > agg.last_activity_at) {
          agg.last_activity_at = item.created_at
        }
        if (item.cancelled_at && item.cancelled_at > agg.last_activity_at) {
          agg.last_activity_at = item.cancelled_at
        }
      }
      await yieldToEventLoop()
    }

    // 3. Scan payments sequentially in table order and aggregate in memory
    let lastPaymentId: string | null = null
    while (true) {
      const payments: PaymentRecord[] =
        lastPaymentId === null
          ? await db.payments.orderBy('id').limit(scanSize).toArray()
          : await db.payments
              .where('id')
              .above(lastPaymentId)
              .limit(scanSize)
              .toArray()
      if (payments.length === 0) break
      lastPaymentId = payments[payments.length - 1].id
      for (const p of payments) {
        const agg = aggByVisit.get(p.visit_id)
        if (!agg) continue
        agg.paid += p.amount
        if (p.created_at > agg.last_activity_at) {
          agg.last_activity_at = p.created_at
        }
      }
      await yieldToEventLoop()
    }

    // 4. Scan dispenses sequentially in table order and subtract from products remaining
    let lastDispenseId: string | null = null
    while (true) {
      const disps: DispenseRecord[] =
        lastDispenseId === null
          ? await db.dispenses.orderBy('id').limit(scanSize).toArray()
          : await db.dispenses
              .where('id')
              .above(lastDispenseId)
              .limit(scanSize)
              .toArray()
      if (disps.length === 0) break
      lastDispenseId = disps[disps.length - 1].id
      for (const d of disps) {
        const agg = aggByVisit.get(d.visit_id)
        if (!agg) continue
        const delta = d.kind === 'dispense' ? -d.quantity : d.quantity
        const prev = agg.products.get(d.bill_item_id)
        if (prev !== undefined) {
          agg.products.set(d.bill_item_id, prev + delta)
        }
        if (d.created_at > agg.last_activity_at) {
          agg.last_activity_at = d.created_at
        }
      }
      await yieldToEventLoop()
    }

    // 5. Write visit_totals in large chunks, skipping visits updated concurrently
    let batch: VisitTotalsRecord[] = []
    for (const [visitId, agg] of aggByVisit) {
      if (dirtySet.has(visitId)) continue
      let drugsToGive = 0
      for (const rem of agg.products.values()) {
        if (rem > 0) drugsToGive += 1
      }
      const balance = agg.total - agg.paid
      batch.push({
        visit_id: visitId,
        clinic_id: agg.clinic_id,
        patient_id: agg.patient_id,
        total: agg.total,
        paid: agg.paid,
        balance,
        status: computeVisitPaymentStatus(agg.total, agg.paid),
        missing_prices: agg.missing_prices,
        drugs_to_give: drugsToGive,
        last_activity_at: agg.last_activity_at,
      })
      if (batch.length >= writeSize) {
        const toPut = batch.filter((row) => !dirtySet.has(row.visit_id))
        batch = []
        if (toPut.length > 0) {
          await db.transaction('rw', [db.visit_totals], async () => {
            const safePut = toPut.filter((row) => !dirtySet.has(row.visit_id))
            if (safePut.length > 0) {
              await db.visit_totals.bulkPut(safePut)
            }
          })
        }
        await yieldToEventLoop()
      }
    }
    if (batch.length > 0) {
      await db.transaction('rw', [db.visit_totals], async () => {
        const safePut = batch.filter((row) => !dirtySet.has(row.visit_id))
        if (safePut.length > 0) {
          await db.visit_totals.bulkPut(safePut)
        }
      })
    }

    // 6. Recompute any visits touched during the rebuild and clear the flag atomically
    await db.transaction(
      'rw',
      [
        db.visits,
        db.bill_items,
        db.payments,
        db.dispenses,
        db.visit_totals,
        db.device_settings,
      ],
      async () => {
        if (dirtySet.size > 0) {
          const dirtyIds = Array.from(dirtySet)
          dirtySet.clear()
          await recomputeVisitTotalsInTx(db, dirtyIds)
        }
        await db.device_settings.delete('visit_totals_rebuild_pending')
      },
    )
  })().finally(() => {
    activeDirtyVisitsByHospital.delete(normalized)
    activeRebuildByHospital.delete(normalized)
  })

  activeRebuildByHospital.set(normalized, task)
  return task
}
