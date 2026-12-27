import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, type CareHubDatabase } from '@/db/database'
import { markNotificationRead } from '@/db/notifications'
import { searchPatients } from '@/db/patients'
import {
  computeLiveStockByBatch,
  computeLiveStockByProduct,
  type StockCatalogProductOption,
} from '@/db/stock'
import type {
  PatientRecord,
  PharmacyShiftRecord,
  ProductUnitRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { hospitalDayRangeUtcIso } from '@/lib/format'
import { isWalkInVisibleInLists } from '@/rules/cashier'
import {
  shiftProductRows,
  unseenHandovers,
  type ShiftProductRow,
} from '@/rules/dispense'
import { matchesAllWords } from '@/rules/patients'

const HOUR_MS = 60 * 60 * 1000

/** Bills with drugs to give, and emergencies of the last 24 hours. */
async function readOpenQueue(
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

function isInOpenQueue(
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

export interface PharmacyWaitingRow {
  visit_id: string
  visit: VisitRecord
  patient: PatientRecord | null
  receipt_number: string | null
  totals: VisitTotalsRecord
  drugs_to_give: number
  /** Where an admitted patient lies now. */
  bed: { room_name: string; bed_label: string | null } | null
}

export function usePharmacyWaitingList(
  code: string,
  clinicId: string,
  rawQuery: string,
): { rows: PharmacyWaitingRow[]; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  const query = rawQuery.trim().toLowerCase()

  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const nowMs = Date.now()

    let candidateTotals: VisitTotalsRecord[] = []
    let visitById = new Map<string, VisitRecord>()

    if (query) {
      const upperQ = rawQuery.trim().toUpperCase()
      const looksLikeCode = /^[RVP]-?\d/i.test(rawQuery.trim())
      const [patientRows, matchingPayments, matchingVisits, walkInVisits] =
        await Promise.all([
          searchPatients(normalized, rawQuery.trim(), 30),
          db.payments
            .where('receipt_number')
            .between(upperQ, `${upperQ}\uffff`, true, true)
            .limit(30)
            .toArray(),
          db.visits
            .where('visit_number')
            .between(upperQ, `${upperQ}\uffff`, true, true)
            .limit(30)
            .toArray(),
          looksLikeCode
            ? Promise.resolve([] as VisitRecord[])
            : db.visits
                .where('clinic_id')
                .equals(clinicId)
                .filter(
                  (v) =>
                    v.is_walk_in &&
                    (v.buyer_name ?? '').toLowerCase().includes(query),
                )
                .limit(30)
                .toArray(),
        ])

      const ptIds = patientRows.map((p) => p.id)
      const ptVisits =
        ptIds.length > 0
          ? await db.visits.where('patient_id').anyOf(ptIds).toArray()
          : []

      const visitIdSet = new Set<string>()
      for (const v of ptVisits) {
        if (v.clinic_id === clinicId) {
          visitIdSet.add(v.id)
          visitById.set(v.id, v)
        }
      }
      for (const v of matchingVisits) {
        if (v.clinic_id === clinicId) {
          visitIdSet.add(v.id)
          visitById.set(v.id, v)
        }
      }
      for (const v of walkInVisits) {
        if (v.clinic_id === clinicId) {
          visitIdSet.add(v.id)
          visitById.set(v.id, v)
        }
      }
      const missingFromPayments: string[] = []
      for (const p of matchingPayments) {
        if (p.clinic_id !== clinicId) continue
        if (!visitIdSet.has(p.visit_id)) {
          visitIdSet.add(p.visit_id)
          missingFromPayments.push(p.visit_id)
        }
      }
      if (missingFromPayments.length > 0) {
        const extra = await db.visits.bulkGet(missingFromPayments)
        for (const v of extra) {
          if (v && v.clinic_id === clinicId) visitById.set(v.id, v)
        }
      }

      const allIds = Array.from(visitById.keys())
      if (allIds.length === 0) return []
      const totalsRaw = await db.visit_totals.bulkGet(allIds)
      for (let i = 0; i < allIds.length; i++) {
        const v = visitById.get(allIds[i])!
        const tot = totalsRaw[i]
        if (tot) {
          candidateTotals.push(tot)
        } else {
          candidateTotals.push({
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
          })
        }
      }
      candidateTotals.sort((a, b) =>
        b.last_activity_at.localeCompare(a.last_activity_at),
      )
    } else {
      const open = await readOpenQueue(db, clinicId, nowMs)
      visitById = open.visitById
      candidateTotals = open.totals
    }

    const visitIds = candidateTotals.map((t) => t.visit_id)
    if (visitIds.length === 0) return []

    const payments = await db.payments
      .where('visit_id')
      .anyOf(visitIds)
      .toArray()

    const patientIds = Array.from(
      new Set(
        Array.from(visitById.values())
          .map((v) => v.patient_id)
          .filter((x): x is string => Boolean(x)),
      ),
    )
    const patientsRaw =
      patientIds.length > 0 ? await db.patients.bulkGet(patientIds) : []
    const patientById = new Map<string, PatientRecord>()
    for (const p of patientsRaw) {
      if (p) patientById.set(p.id, p)
    }

    const firstReceiptByVisit = new Map<string, string>()
    for (const p of payments) {
      if (
        (p.kind === 'payment' || p.kind === 'deposit') &&
        !firstReceiptByVisit.has(p.visit_id)
      ) {
        firstReceiptByVisit.set(p.visit_id, p.receipt_number)
      }
    }

    const admittedIds = visitIds.filter((id) => {
      const v = visitById.get(id)
      return v?.admitted_at && !v.discharged_at
    })
    const beds = (
      admittedIds.length > 0
        ? await db.bed_stays.where('visit_id').anyOf(admittedIds).toArray()
        : []
    ).filter((b) => b.ended_at === null)
    const rooms = await db.services.bulkGet(beds.map((b) => b.room_service_id))
    const bedByVisit = new Map(
      beds.map((b, at) => [
        b.visit_id,
        { room_name: rooms[at]?.name ?? '', bed_label: b.bed_label },
      ]),
    )

    const rows: PharmacyWaitingRow[] = []
    for (const tot of candidateTotals) {
      const visit = visitById.get(tot.visit_id)
      if (!visit) continue
      const patient = visit.patient_id
        ? (patientById.get(visit.patient_id) ?? null)
        : null

      if (!query && !isInOpenQueue(visit, tot, nowMs)) continue

      rows.push({
        visit_id: visit.id,
        visit,
        patient,
        receipt_number: firstReceiptByVisit.get(visit.id) ?? null,
        totals: tot,
        drugs_to_give: tot.drugs_to_give ?? 0,
        bed: bedByVisit.get(visit.id) ?? null,
      })
    }

    return rows
  }, [normalized, valid, clinicId, query, rawQuery])

  return { rows: data ?? [], loading: data === undefined }
}

export interface ProductBrowseResult {
  items: StockCatalogProductOption[]
  /** All that match, also those that are not shown. */
  total: number
  categories: string[]
  /** What the result was searched with: Enter waits until it fits. */
  resolvedQuery: string
}

/** The shelf of the pharmacy: everything to begin with, less while typing. */
export function useProductBrowse(
  code: string,
  rawQuery: string,
  options: { category: string; onlyInPharmacy: boolean; limit: number },
): ProductBrowseResult | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const { category, onlyInPharmacy, limit } = options
  return useLiveQuery(async () => {
    if (!valid) return undefined
    const db = getHospitalDb(normalized)
    const [products, live] = await Promise.all([
      db.products.filter((p) => p.active).toArray(),
      computeLiveStockByProduct(db),
    ])
    const query = rawQuery.trim().toLowerCase()
    const stockOf = (id: string) => live.get(id) ?? { store: 0, pharmacy: 0 }
    const matches = products
      .filter(
        (p) =>
          (!category || p.category === category) &&
          (!onlyInPharmacy || stockOf(p.id).pharmacy > 0) &&
          (!query ||
            matchesAllWords(
              `${p.name} ${p.strength ?? ''} ${p.form ?? ''} ${p.category}`,
              query,
            )),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    const shown = matches.slice(0, limit)
    const ids = shown.map((p) => p.id)
    const [units, batches, byBatch] = await Promise.all([
      db.product_units.where('product_id').anyOf(ids).toArray(),
      db.batches.where('product_id').anyOf(ids).toArray(),
      ids.length > 0
        ? computeLiveStockByBatch(db, ids)
        : Promise.resolve(
            new Map<string, { store: number; pharmacy: number }>(),
          ),
    ])
    const unitsByProduct = new Map<string, ProductUnitRecord[]>()
    for (const u of units) {
      if (!u.active) continue
      unitsByProduct.set(u.product_id, [
        ...(unitsByProduct.get(u.product_id) ?? []),
        u,
      ])
    }
    return {
      items: shown.map((product) => {
        const packs = (unitsByProduct.get(product.id) ?? []).sort(
          (a, b) => a.size - b.size,
        )
        const stock = stockOf(product.id)
        return {
          product,
          units: packs,
          smallestUnit: packs.find((u) => u.size === 1) ?? packs[0] ?? null,
          storeQty: stock.store,
          pharmacyQty: stock.pharmacy,
          packSize: packs.reduce((max, u) => Math.max(max, u.size), 1),
          pharmacyBatches: batches
            .filter((b) => b.product_id === product.id)
            .map((b) => ({
              batch_id: b.id,
              batch_number: b.batch_number,
              expiry_date: b.expiry_date,
              is_not_known: Boolean(b.is_not_known),
              quantity: byBatch.get(b.id)?.pharmacy ?? 0,
            })),
        }
      }),
      total: matches.length,
      categories: [...new Set(products.map((p) => p.category))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
      resolvedQuery: rawQuery,
    }
  }, [normalized, valid, rawQuery, category, onlyInPharmacy, limit])
}

export interface DrugStock {
  quantity: number
  packSize: number
  batches: StockCatalogProductOption['pharmacyBatches']
}

/** What the pharmacy holds now of the drugs on a list. */
export function useDrugStock(
  code: string,
  productIds: readonly string[],
): ReadonlyMap<string, DrugStock> | undefined {
  const normalized = normalizeHospitalCode(code)
  const key = [...new Set(productIds)].sort().join(',')
  return useLiveQuery(async () => {
    const ids = key ? key.split(',') : []
    if (ids.length === 0 || !isValidHospitalCode(normalized)) return new Map()
    const db = getHospitalDb(normalized)
    const [batches, units, live, byBatch] = await Promise.all([
      db.batches.where('product_id').anyOf(ids).toArray(),
      db.product_units.where('product_id').anyOf(ids).toArray(),
      computeLiveStockByProduct(db),
      computeLiveStockByBatch(db, ids),
    ])
    return new Map(
      ids.map((id) => [
        id,
        {
          quantity: live.get(id)?.pharmacy ?? 0,
          packSize: units.reduce(
            (max, u) =>
              u.product_id === id && u.active ? Math.max(max, u.size) : max,
            1,
          ),
          batches: batches
            .filter((b) => b.product_id === id)
            .map((b) => ({
              batch_id: b.id,
              batch_number: b.batch_number,
              expiry_date: b.expiry_date,
              is_not_known: Boolean(b.is_not_known),
              quantity: byBatch.get(b.id)?.pharmacy ?? 0,
            })),
        },
      ]),
    )
  }, [normalized, key])
}

/** Everything one pharmacist did with the stock of the pharmacy in a period. */
async function readShiftRows(
  db: CareHubDatabase,
  clinicId: string,
  staffId: string,
  afterIso: string,
  untilIso: string,
) {
  const movements = await db.stock_movements
    .where('created_at')
    .between(afterIso, untilIso, false, true)
    .and(
      (m) =>
        m.clinic_id === clinicId &&
        m.location === 'pharmacy' &&
        m.created_by === staffId,
    )
    .toArray()
  const ids = [...new Set(movements.map((m) => m.product_id))]
  const products = await db.products.bulkGet(ids)
  const byId = new Map(ids.map((id, at) => [id, products[at]]))
  return shiftProductRows(movements, (id) => {
    const p = byId.get(id)
    return {
      name: p ? [p.name, p.strength].filter(Boolean).join(' ') : id,
      unitName: p?.smallest_unit_name ?? '',
    }
  })
}

const dayBefore = (iso: string) =>
  new Date(Date.parse(iso) - 24 * HOUR_MS).toISOString()

/** A shift begins where the last one of the same person ended, at most a day ago. */
async function previousClosing(
  db: CareHubDatabase,
  clinicId: string,
  staffId: string,
  beforeIso: string | null,
): Promise<string | null> {
  const own = await db.pharmacy_shifts
    .where('pharmacist_id')
    .equals(staffId)
    .and(
      (s) =>
        s.clinic_id === clinicId && (!beforeIso || s.closed_at < beforeIso),
    )
    .toArray()
  return own.reduce<string | null>(
    (last, s) => (!last || s.closed_at > last ? s.closed_at : last),
    null,
  )
}

export interface OpenPharmacyShift {
  rows: ShiftProductRow[]
  /** First thing this person did in the shift. */
  periodFrom: string | null
}

export function useOpenPharmacyShift(
  code: string,
  clinicId: string,
  staffId: string,
): OpenPharmacyShift | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(staffId)
  return useLiveQuery(async () => {
    if (!valid) return undefined
    const db = getHospitalDb(normalized)
    const since =
      (await previousClosing(db, clinicId, staffId, null)) ??
      dayBefore(new Date().toISOString())
    return readShiftRows(db, clinicId, staffId, since, '\uffff')
  }, [normalized, valid, clinicId, staffId])
}

export interface ClosedPharmacyShift {
  shift: PharmacyShiftRecord
  rows: ShiftProductRow[]
  pharmacistName: string
  deviceLabel: string
  /** Not sent from this computer yet. */
  waiting: boolean
}

/** One closed shift with what was given out, back and removed in it. */
export function useClosedPharmacyShift(
  code: string,
  shiftId: string | null,
): ClosedPharmacyShift | null | undefined {
  const normalized = normalizeHospitalCode(code)
  return useLiveQuery(async () => {
    if (!shiftId || !isValidHospitalCode(normalized)) return null
    const db = getHospitalDb(normalized)
    const shift = await db.pharmacy_shifts.get(shiftId)
    if (!shift) return null
    const since =
      (await previousClosing(
        db,
        shift.clinic_id,
        shift.pharmacist_id,
        shift.closed_at,
      )) ?? dayBefore(shift.period_from ?? shift.closed_at)
    const [{ rows }, staff, device, waiting] = await Promise.all([
      readShiftRows(
        db,
        shift.clinic_id,
        shift.pharmacist_id,
        since,
        shift.closed_at,
      ),
      db.staff.get(shift.pharmacist_id),
      db.devices.get(shift.device_id),
      db.pending_marks
        .filter((m) => m.table === 'pharmacy_shifts' && m.record_id === shiftId)
        .count(),
    ])
    return {
      shift,
      rows,
      pharmacistName: staff?.full_name ?? '',
      deviceLabel: device?.label ?? '',
      waiting: waiting > 0,
    }
  }, [normalized, shiftId])
}

export interface PharmacyHandover {
  shift: PharmacyShiftRecord
  pharmacistName: string
  deviceLabel: string
}

const HANDOVER_DAYS = 3
const seenKey = (shiftId: string) => `pharmacy-shift:${shiftId}`

/** The newest closed shift that this person has not seen on this computer. */
export function usePharmacyHandover(
  code: string,
  clinicId: string,
  staffId: string,
  timeZone: string | null,
): PharmacyHandover | null | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(staffId)
  return useLiveQuery(async () => {
    if (!valid) return undefined
    const db = getHospitalDb(normalized)
    const now = new Date()
    const from = new Date(
      now.getTime() - HANDOVER_DAYS * 24 * HOUR_MS,
    ).toISOString()
    const [shifts, seen] = await Promise.all([
      db.pharmacy_shifts
        .where('[clinic_id+closed_at]')
        .between([clinicId, from], [clinicId, '\uffff'])
        .toArray(),
      db.notification_reads.where('staff_id').equals(staffId).toArray(),
    ])
    const seenNotes = new Set(seen.map((r) => r.notification_id))
    const [shift] = unseenHandovers({
      shifts,
      staffId,
      seenIds: new Set(
        shifts.filter((s) => seenNotes.has(seenKey(s.id))).map((s) => s.id),
      ),
      dayStartIso: hospitalDayRangeUtcIso(now, timeZone).startIso,
    })
    if (!shift) return null
    const [staff, device] = await Promise.all([
      db.staff.get(shift.pharmacist_id),
      db.devices.get(shift.device_id),
    ])
    return {
      shift,
      pharmacistName: staff?.full_name ?? '',
      deviceLabel: device?.label ?? '',
    }
  }, [normalized, valid, clinicId, staffId, timeZone])
}

/** Kept on this computer only: what was seen is nobody else's business. */
export async function markHandoverSeen(
  code: string,
  staffId: string,
  shiftId: string,
): Promise<void> {
  await markNotificationRead(code, staffId, [seenKey(shiftId)])
}
