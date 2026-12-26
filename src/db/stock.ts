import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, type CareHubDatabase } from '@/db/database'
import { searchPatients } from '@/db/patients'
import type {
  BatchRecord,
  BillItemRecord,
  DispenseRecord,
  PatientRecord,
  ProductRecord,
  ProductUnitRecord,
  StaffRecord,
  StockDocumentRecord,
  StockMovementRecord,
  StockRequestRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { isWalkInVisibleInLists } from '@/rules/cashier'
import { matchesAllWords } from '@/rules/patients'
import {
  computeProductStockWarnings,
  pickProductsToCountThisWeek,
  type BatchStockCandidate,
  type StockLocation,
  type StockWarningCode,
} from '@/rules/stock'
import { todayIsoDateInTimeZone } from '@/lib/format'

/**
 * Single source of truth for live stock: server stock_levels + this computer's pending movements.
 */
export async function computeLiveStockByBatch(
  db: CareHubDatabase,
  productIds?: readonly string[],
): Promise<Map<string, { store: number; pharmacy: number }>> {
  const [levels, pendingMarks] = await Promise.all([
    productIds && productIds.length > 0
      ? db.stock_levels
          .where('product_id')
          .anyOf([...productIds])
          .toArray()
      : db.stock_levels.toArray(),
    db.pending_marks.toArray(),
  ])

  const pendingMovIds = pendingMarks
    .filter((m) => m.table === 'stock_movements')
    .map((m) => m.record_id)

  const pendingMovs =
    pendingMovIds.length > 0
      ? (await db.stock_movements.bulkGet(pendingMovIds)).filter(
          (m): m is StockMovementRecord => Boolean(m),
        )
      : []

  const filterSet =
    productIds && productIds.length > 0 ? new Set(productIds) : null
  const byBatch = new Map<string, { store: number; pharmacy: number }>()

  for (const lvl of levels) {
    if (filterSet && !filterSet.has(lvl.product_id)) continue
    const entry = byBatch.get(lvl.batch_id) ?? { store: 0, pharmacy: 0 }
    if (lvl.location === 'store') entry.store += lvl.quantity
    else entry.pharmacy += lvl.quantity
    byBatch.set(lvl.batch_id, entry)
  }

  for (const mov of pendingMovs) {
    if (filterSet && !filterSet.has(mov.product_id)) continue
    const entry = byBatch.get(mov.batch_id) ?? { store: 0, pharmacy: 0 }
    if (mov.location === 'store') entry.store += mov.quantity
    else entry.pharmacy += mov.quantity
    byBatch.set(mov.batch_id, entry)
  }

  return byBatch
}

export async function computeLiveStockByProduct(
  db: CareHubDatabase,
  productIds?: readonly string[],
): Promise<Map<string, { store: number; pharmacy: number }>> {
  const [levels, pendingMarks] = await Promise.all([
    productIds && productIds.length > 0
      ? db.stock_levels
          .where('product_id')
          .anyOf([...productIds])
          .toArray()
      : db.stock_levels.toArray(),
    db.pending_marks.toArray(),
  ])

  const pendingMovIds = pendingMarks
    .filter((m) => m.table === 'stock_movements')
    .map((m) => m.record_id)

  const pendingMovs =
    pendingMovIds.length > 0
      ? (await db.stock_movements.bulkGet(pendingMovIds)).filter(
          (m): m is StockMovementRecord => Boolean(m),
        )
      : []

  const filterSet =
    productIds && productIds.length > 0 ? new Set(productIds) : null
  const byProd = new Map<string, { store: number; pharmacy: number }>()

  for (const lvl of levels) {
    if (filterSet && !filterSet.has(lvl.product_id)) continue
    const entry = byProd.get(lvl.product_id) ?? { store: 0, pharmacy: 0 }
    if (lvl.location === 'store') entry.store += lvl.quantity
    else entry.pharmacy += lvl.quantity
    byProd.set(lvl.product_id, entry)
  }

  for (const mov of pendingMovs) {
    if (filterSet && !filterSet.has(mov.product_id)) continue
    const entry = byProd.get(mov.product_id) ?? { store: 0, pharmacy: 0 }
    if (mov.location === 'store') entry.store += mov.quantity
    else entry.pharmacy += mov.quantity
    byProd.set(mov.product_id, entry)
  }

  return byProd
}

export async function getLiveBatchCandidatesForProduct(
  code: string,
  productId: string,
  location: StockLocation,
): Promise<BatchStockCandidate[]> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const [batches, liveByBatch] = await Promise.all([
    db.batches.where('product_id').equals(productId).toArray(),
    computeLiveStockByBatch(db, [productId]),
  ])
  return batches.map((b) => {
    const qty = liveByBatch.get(b.id)?.[location] ?? 0
    return {
      batch_id: b.id,
      batch_number: b.batch_number ?? null,
      expiry_date: b.expiry_date ?? null,
      is_not_known: Boolean(b.is_not_known),
      quantity: qty,
    }
  })
}

export interface ProductStockSummaryRow {
  id: string
  product: ProductRecord
  storeQty: number
  pharmacyQty: number
  nearestExpiry: string | null
  worstWarning: StockWarningCode | null
  warnings: StockWarningCode[]
  smallestUnit: ProductUnitRecord | null
  packUnit: ProductUnitRecord | null
}

export function useStockList(
  code: string,
  timeZone?: string | null,
  expiryWarningDays = 90,
): {
  rows: ProductStockSummaryRow[]
  needsFirstCountCount: number
  loading: boolean
} {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const data = useLiveQuery(async () => {
    if (!valid) return { rows: [], needsFirstCountCount: 0 }
    const db = getHospitalDb(normalized)
    const today = todayIsoDateInTimeZone(new Date(), timeZone)
    const [products, units, batches, liveByBatch] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      db.batches.toArray(),
      computeLiveStockByBatch(db),
    ])

    const unitsByProd = new Map<string, ProductUnitRecord[]>()
    for (const u of units) {
      const list = unitsByProd.get(u.product_id) ?? []
      list.push(u)
      unitsByProd.set(u.product_id, list)
    }

    const batchesByProd = new Map<string, BatchRecord[]>()
    for (const b of batches) {
      const list = batchesByProd.get(b.product_id) ?? []
      list.push(b)
      batchesByProd.set(b.product_id, list)
    }

    const rows: ProductStockSummaryRow[] = []
    let needsFirstCountCount = 0

    for (const product of products) {
      const pBatches = batchesByProd.get(product.id) ?? []
      let storeQty = 0
      let pharmacyQty = 0
      const batchInfos = pBatches.map((b) => {
        const live = liveByBatch.get(b.id) ?? { store: 0, pharmacy: 0 }
        storeQty += live.store
        pharmacyQty += live.pharmacy
        return {
          expiry_date: b.expiry_date ?? null,
          is_not_known: Boolean(b.is_not_known),
          quantity: live.store + live.pharmacy,
        }
      })

      if (product.active && pBatches.length === 0) {
        needsFirstCountCount += 1
      }

      // Stopped drugs with zero stock do not appear in the Stock list
      if (!product.active && storeQty <= 0 && pharmacyQty <= 0) continue

      const warn = computeProductStockWarnings({
        active: product.active,
        storeQty,
        pharmacyQty,
        lowStockLevel: product.low_stock_level,
        batches: batchInfos,
        todayIsoDate: today,
        expiryWarningDays,
      })

      const pUnits = (unitsByProd.get(product.id) ?? [])
        .filter((u) => u.active)
        .sort((a, b) => a.size - b.size)

      rows.push({
        id: product.id,
        product,
        storeQty,
        pharmacyQty,
        nearestExpiry: warn.nearestExpiry,
        worstWarning: warn.worst,
        warnings: warn.all,
        smallestUnit: pUnits.find((u) => u.size === 1) ?? pUnits[0] ?? null,
        packUnit: pUnits.find((u) => u.size > 1) ?? null,
      })
    }

    rows.sort((a, b) => a.product.name.localeCompare(b.product.name))
    return { rows, needsFirstCountCount }
  }, [normalized, valid, timeZone, expiryWarningDays])

  return {
    rows: data?.rows ?? [],
    needsFirstCountCount: data?.needsFirstCountCount ?? 0,
    loading: data === undefined,
  }
}

export interface ProductBatchRow {
  batch: BatchRecord
  storeQty: number
  pharmacyQty: number
}

export function useProductStockDetail(
  code: string,
  productId: string,
  movementLimit = 50,
) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(productId)
  return useLiveQuery(async () => {
    if (!valid) return null
    const db = getHospitalDb(normalized)
    const [batches, liveByBatch, movements, staffRows, docs, units, barcodes] =
      await Promise.all([
        db.batches.where('product_id').equals(productId).toArray(),
        computeLiveStockByBatch(db, [productId]),
        db.stock_movements.where('product_id').equals(productId).toArray(),
        db.staff.toArray(),
        db.stock_documents.toArray(),
        db.product_units.where('product_id').equals(productId).toArray(),
        db.product_barcodes.where('product_id').equals(productId).toArray(),
      ])

    batches.sort((a, b) => {
      if (Boolean(a.is_not_known) !== Boolean(b.is_not_known)) {
        return a.is_not_known ? 1 : -1
      }
      return (a.expiry_date ?? '9999-12-31').localeCompare(
        b.expiry_date ?? '9999-12-31',
      )
    })

    const batchRows: ProductBatchRow[] = batches.map((batch) => {
      const live = liveByBatch.get(batch.id) ?? { store: 0, pharmacy: 0 }
      return { batch, storeQty: live.store, pharmacyQty: live.pharmacy }
    })

    movements.sort((a, b) => b.created_at.localeCompare(a.created_at))
    const staffNames: Record<string, string> = {}
    for (const s of staffRows) staffNames[s.id] = s.full_name
    const docById = new Map(docs.map((d) => [d.id, d]))
    const batchById = new Map(batches.map((b) => [b.id, b]))

    return {
      batches: batchRows,
      movements: movements.slice(0, movementLimit),
      totalMovements: movements.length,
      staffNames,
      docById,
      batchById,
      units: units.filter((u) => u.active).sort((a, b) => a.size - b.size),
      barcodes: barcodes.filter((b) => b.active),
    }
  }, [normalized, valid, productId, movementLimit])
}

export async function findDuplicateDelivery(
  code: string,
  supplier: string,
  invoice: string,
): Promise<StockDocumentRecord | null> {
  const s = supplier.trim().toLowerCase()
  const inv = invoice.trim().toLowerCase()
  if (!s || !inv) return null
  const db = getHospitalDb(normalizeHospitalCode(code))
  const docs = await db.stock_documents.toArray()
  return (
    docs.find(
      (d) =>
        d.kind === 'delivery' &&
        (d.supplier ?? '').trim().toLowerCase() === s &&
        (d.supplier_invoice ?? '').trim().toLowerCase() === inv,
    ) ?? null
  )
}

export interface PharmacyWaitingRow {
  visit_id: string
  visit: VisitRecord
  patient: PatientRecord | null
  receipt_number: string | null
  totals: VisitTotalsRecord
  drugs_to_give: number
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
    const cutoff24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()
    const cutoff7dIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()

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
      if (ids.length === 0) return []
      const visitsRaw = await db.visits.bulkGet(ids)
      for (const v of visitsRaw) {
        if (v) visitById.set(v.id, v)
      }
      candidateTotals = Array.from(mergedByVisitId.values()).sort((a, b) =>
        b.last_activity_at.localeCompare(a.last_activity_at),
      )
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

    const rows: PharmacyWaitingRow[] = []
    for (const tot of candidateTotals) {
      const visit = visitById.get(tot.visit_id)
      if (!visit) continue
      const drugsToGive = tot.drugs_to_give ?? 0
      const patient = visit.patient_id
        ? (patientById.get(visit.patient_id) ?? null)
        : null

      if (!query) {
        if (!isWalkInVisibleInLists(visit, tot.paid, new Date(nowMs))) continue
        const isRecentEmergency =
          visit.is_emergency && visit.opened_at >= cutoff24hIso
        const isAdmittedActive = Boolean(
          visit.admitted_at && !visit.discharged_at,
        )
        const withinSevenDays = tot.last_activity_at >= cutoff7dIso
        if (
          !isRecentEmergency &&
          !(drugsToGive > 0 && (withinSevenDays || isAdmittedActive))
        ) {
          continue
        }
      }

      rows.push({
        visit_id: visit.id,
        visit,
        patient,
        receipt_number: firstReceiptByVisit.get(visit.id) ?? null,
        totals: tot,
        drugs_to_give: drugsToGive,
      })
    }

    return rows
  }, [normalized, valid, clinicId, query, rawQuery])

  return { rows: data ?? [], loading: data === undefined }
}

export interface DispenseBillItemDetail {
  item: BillItemRecord
  product: ProductRecord | null
  dispensedSmallest: number
  returnedSmallest: number
  takenOffUnits: number
  leftSmallest: number
  dispenses: DispenseRecord[]
}

export function useDispenseDetail(
  code: string,
  visitId: string,
  extraProductIds: readonly string[] = [],
) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(visitId)
  const extraKey = extraProductIds.join(',')
  return useLiveQuery(async () => {
    if (!valid) return null
    const db = getHospitalDb(normalized)
    const visit = await db.visits.get(visitId)
    if (!visit) return null

    const [
      patient,
      billItems,
      dispenses,
      cachedTotals,
      bedStays,
      services,
      staffRows,
      paymentCount,
    ] = await Promise.all([
      visit.patient_id ? db.patients.get(visit.patient_id) : undefined,
      db.bill_items.where('visit_id').equals(visitId).toArray(),
      db.dispenses.where('visit_id').equals(visitId).toArray(),
      db.visit_totals.get(visitId),
      db.bed_stays.where('visit_id').equals(visitId).toArray(),
      db.services.toArray(),
      db.staff.toArray(),
      db.payments.where('visit_id').equals(visitId).count(),
    ])

    const productIds = Array.from(
      new Set([
        ...billItems
          .map((i) => i.product_id)
          .filter((x): x is string => Boolean(x)),
        ...(extraKey ? extraKey.split(',').filter(Boolean) : []),
      ]),
    )
    const [productsRaw, batches, liveByBatch, movements, allUnits] =
      productIds.length > 0
        ? await Promise.all([
            db.products.bulkGet(productIds),
            db.batches.where('product_id').anyOf(productIds).toArray(),
            computeLiveStockByBatch(db, productIds),
            db.stock_movements
              .where('dispense_id')
              .anyOf(dispenses.map((d) => d.id))
              .toArray(),
            db.product_units.where('product_id').anyOf(productIds).toArray(),
          ])
        : [[], [], new Map(), [], []]

    const productById = new Map<string, ProductRecord>()
    for (const p of productsRaw) if (p) productById.set(p.id, p)

    const unitsByProduct = new Map<string, ProductUnitRecord[]>()
    for (const u of allUnits) {
      if (!u.active) continue
      const list = unitsByProduct.get(u.product_id) ?? []
      list.push(u)
      unitsByProduct.set(u.product_id, list)
    }
    for (const list of unitsByProduct.values()) {
      list.sort((a, b) => a.size - b.size)
    }

    const batchesByProduct = new Map<string, BatchStockCandidate[]>()
    for (const b of batches) {
      const list = batchesByProduct.get(b.product_id) ?? []
      list.push({
        batch_id: b.id,
        batch_number: b.batch_number ?? null,
        expiry_date: b.expiry_date ?? null,
        is_not_known: Boolean(b.is_not_known),
        quantity: liveByBatch.get(b.id)?.pharmacy ?? 0,
      })
      batchesByProduct.set(b.product_id, list)
    }

    const takenOffByItem = new Map<string, number>()
    for (const it of billItems) {
      if (it.cancelled_at === null && it.takes_back_item_id) {
        takenOffByItem.set(
          it.takes_back_item_id,
          (takenOffByItem.get(it.takes_back_item_id) ?? 0) +
            Math.abs(it.quantity),
        )
      }
    }

    const dispensesByItem = new Map<string, DispenseRecord[]>()
    for (const d of dispenses) {
      const list = dispensesByItem.get(d.bill_item_id) ?? []
      list.push(d)
      dispensesByItem.set(d.bill_item_id, list)
    }

    const items: DispenseBillItemDetail[] = billItems
      .filter(
        (it) =>
          it.kind === 'product' &&
          it.cancelled_at === null &&
          !it.takes_back_item_id,
      )
      .map((item) => {
        const dList = dispensesByItem.get(item.id) ?? []
        let dispSum = 0
        let retSum = 0
        for (const d of dList) {
          if (d.kind === 'dispense') dispSum += d.quantity
          else retSum += d.quantity
        }
        const takenOff = takenOffByItem.get(item.id) ?? 0
        const left = Math.max(
          0,
          item.quantity * item.unit_size -
            takenOff * item.unit_size -
            (dispSum - retSum),
        )
        return {
          item,
          product: item.product_id
            ? (productById.get(item.product_id) ?? null)
            : null,
          dispensedSmallest: dispSum,
          returnedSmallest: retSum,
          takenOffUnits: takenOff,
          leftSmallest: left,
          dispenses: dList,
        }
      })

    const activeBed = bedStays.find((b) => b.ended_at === null) ?? null
    const serviceById = new Map(services.map((s) => [s.id, s]))

    const movsByDispense = new Map<string, StockMovementRecord[]>()
    for (const m of movements) {
      if (!m.dispense_id) continue
      const list = movsByDispense.get(m.dispense_id) ?? []
      list.push(m)
      movsByDispense.set(m.dispense_id, list)
    }

    const batchById = new Map(batches.map((b) => [b.id, b]))
    const staffNames: Record<string, string> = {}
    for (const s of staffRows) staffNames[s.id] = s.full_name

    return {
      visit,
      patient: patient ?? null,
      totals: cachedTotals ?? null,
      items,
      dispenses: [...dispenses].sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      ),
      batchesByProduct,
      unitsByProduct,
      movsByDispense,
      batchById,
      staffNames,
      paymentCount,
      activeBed: activeBed
        ? {
            bed_label: activeBed.bed_label,
            room_name: serviceById.get(activeBed.room_service_id)?.name ?? '',
          }
        : null,
    }
  }, [normalized, valid, visitId, extraKey])
}

export function useCountStockData(code: string, location: StockLocation) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  return useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const [products, units, batches, liveByBatch] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      db.batches.toArray(),
      computeLiveStockByBatch(db),
    ])

    const prodById = new Map(products.map((p) => [p.id, p]))
    const packByProd = new Map<string, ProductUnitRecord>()
    for (const u of units) {
      if (u.active && u.size > 1) {
        const cur = packByProd.get(u.product_id)
        if (!cur || u.size < cur.size) packByProd.set(u.product_id, u)
      }
    }

    const rows = batches
      .map((batch) => {
        const product = prodById.get(batch.product_id)
        if (!product) return null
        const appQty = liveByBatch.get(batch.id)?.[location] ?? 0
        if (!product.active && appQty === 0) return null
        return {
          batch,
          product,
          packSize: packByProd.get(product.id)?.size ?? 1,
          appQty,
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    rows.sort((a, b) => {
      const nc = a.product.name.localeCompare(b.product.name)
      if (nc !== 0) return nc
      return (a.batch.expiry_date ?? '9999-12-31').localeCompare(
        b.batch.expiry_date ?? '9999-12-31',
      )
    })
    return rows
  }, [normalized, valid, location])
}

export interface StockCatalogProductOption {
  product: ProductRecord
  units: ProductUnitRecord[]
  smallestUnit: ProductUnitRecord | null
  storeQty: number
  pharmacyQty: number
  packSize: number
  pharmacyBatches: BatchStockCandidate[]
}

export function useProductCatalogSearch(
  code: string,
  rawQuery: string,
  options: { includeInactive?: boolean; limit?: number } = {},
): { items: StockCatalogProductOption[]; resolvedQuery: string } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const query = rawQuery.trim().toLowerCase()
  const includeInactive = Boolean(options.includeInactive)
  const limit = options.limit ?? 12

  const data = useLiveQuery(async () => {
    if (!valid || !query) return { items: [], resolvedQuery: rawQuery }
    const db = getHospitalDb(normalized)
    const [products, units] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
    ])
    const matched = products
      .filter((p) => (includeInactive ? true : p.active))
      .filter((p) =>
        matchesAllWords(
          `${p.name} ${p.strength ?? ''} ${p.form ?? ''} ${p.category}`,
          query,
        ),
      )
      .slice(0, limit)
    if (matched.length === 0) return { items: [], resolvedQuery: rawQuery }
    const matchedIds = matched.map((p) => p.id)
    const [liveByProd, liveByBatch, allBatches] = await Promise.all([
      computeLiveStockByProduct(db, matchedIds),
      computeLiveStockByBatch(db, matchedIds),
      db.batches.where('product_id').anyOf(matchedIds).toArray(),
    ])
    const unitsByProd = new Map<string, ProductUnitRecord[]>()
    for (const u of units) {
      if (!u.active) continue
      const list = unitsByProd.get(u.product_id) ?? []
      list.push(u)
      unitsByProd.set(u.product_id, list)
    }
    const batchesByProd = new Map<string, BatchRecord[]>()
    for (const b of allBatches) {
      const list = batchesByProd.get(b.product_id) ?? []
      list.push(b)
      batchesByProd.set(b.product_id, list)
    }
    const items = matched.map((product) => {
      const pUnits = (unitsByProd.get(product.id) ?? []).sort(
        (a, b) => a.size - b.size,
      )
      const live = liveByProd.get(product.id) ?? { store: 0, pharmacy: 0 }
      const largestPack = pUnits.reduce((m, u) => Math.max(m, u.size), 1)
      const pBatches: BatchStockCandidate[] = (
        batchesByProd.get(product.id) ?? []
      ).map((b) => ({
        batch_id: b.id,
        batch_number: b.batch_number,
        expiry_date: b.expiry_date,
        is_not_known: Boolean(b.is_not_known),
        quantity: liveByBatch.get(b.id)?.pharmacy ?? 0,
      }))
      return {
        product,
        units: pUnits,
        smallestUnit: pUnits.find((u) => u.size === 1) ?? pUnits[0] ?? null,
        storeQty: live.store,
        pharmacyQty: live.pharmacy,
        packSize: largestPack,
        pharmacyBatches: pBatches,
      }
    })
    return { items, resolvedQuery: rawQuery }
  }, [normalized, valid, rawQuery, query, includeInactive, limit])

  return data ?? { items: [], resolvedQuery: '' }
}

export async function findProductOptionForPharmacyByBarcode(
  code: string,
  clinicId: string,
  barcode: string,
): Promise<{
  option: StockCatalogProductOption
  scannedUnitId: string
} | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const trimmed = barcode.trim()
  if (!trimmed) return null
  const link = await db.product_barcodes
    .where('code')
    .equals(trimmed)
    .and((b) => b.clinic_id === clinicId && b.active)
    .first()
  if (!link) return null
  const [product, allUnits, allBatches, liveByProd, liveByBatch] =
    await Promise.all([
      db.products.get(link.product_id),
      db.product_units.where('product_id').equals(link.product_id).toArray(),
      db.batches.where('product_id').equals(link.product_id).toArray(),
      computeLiveStockByProduct(db, [link.product_id]),
      computeLiveStockByBatch(db, [link.product_id]),
    ])
  if (!product || !product.active) return null
  const pUnits = allUnits
    .filter((u) => u.active)
    .sort((a, b) => a.size - b.size)
  const live = liveByProd.get(product.id) ?? { store: 0, pharmacy: 0 }
  const largestPack = pUnits.reduce((m, u) => Math.max(m, u.size), 1)
  const pBatches: BatchStockCandidate[] = allBatches.map((b) => ({
    batch_id: b.id,
    batch_number: b.batch_number,
    expiry_date: b.expiry_date,
    is_not_known: Boolean(b.is_not_known),
    quantity: liveByBatch.get(b.id)?.pharmacy ?? 0,
  }))
  return {
    option: {
      product,
      units: pUnits,
      smallestUnit: pUnits.find((u) => u.size === 1) ?? pUnits[0] ?? null,
      storeQty: live.store,
      pharmacyQty: live.pharmacy,
      packSize: largestPack,
      pharmacyBatches: pBatches,
    },
    scannedUnitId: link.unit_id,
  }
}

export async function findProductUnitByBarcodeForStock(
  code: string,
  barcode: string,
): Promise<{
  product: ProductRecord
  unit: ProductUnitRecord
  units: ProductUnitRecord[]
} | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const trimmed = barcode.trim()
  if (!trimmed) return null
  const hits = await db.product_barcodes.where('code').equals(trimmed).toArray()
  const active = hits.find((h) => h.active)
  if (!active) return null
  const [product, unit, allUnits] = await Promise.all([
    db.products.get(active.product_id),
    db.product_units.get(active.unit_id),
    db.product_units.where('product_id').equals(active.product_id).toArray(),
  ])
  if (!product || !unit) return null
  return {
    product,
    unit,
    units: allUnits.filter((u) => u.active).sort((a, b) => a.size - b.size),
  }
}

export interface OpeningCountRowData {
  product: ProductRecord
  price: number | null
  packSize: number | null
  hasStoreMovements: boolean
  hasPharmacyMovements: boolean
  storeQty: number
  pharmacyQty: number
  needsCount: boolean
  openingDocId: string | null
  opened: {
    batchId: string
    batch: string
    expiry: string
    store: number
    pharmacy: number
  }[]
}

export function useOpeningCountsData(
  code: string,
): OpeningCountRowData[] | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  return useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const [products, units, batches, movs, liveByProd] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      db.batches.toArray(),
      db.stock_movements.toArray(),
      computeLiveStockByProduct(db),
    ])
    const batchById = new Map(batches.map((b) => [b.id, b]))
    const hasStoreMovByProd = new Set<string>()
    const hasPharmMovByProd = new Set<string>()
    const openingDocByProd = new Map<string, string>()
    const byProdBatch = new Map<
      string,
      {
        productId: string
        batchId: string
        batch: string
        expiry: string
        store: number
        pharmacy: number
      }
    >()
    for (const m of movs) {
      if (m.location === 'store') hasStoreMovByProd.add(m.product_id)
      else hasPharmMovByProd.add(m.product_id)

      if (m.kind === 'opening') {
        if (m.document_id && !openingDocByProd.has(m.product_id)) {
          openingDocByProd.set(m.product_id, m.document_id)
        }
        const b = batchById.get(m.batch_id)
        const key = `${m.product_id}:${m.batch_id}`
        const cur = byProdBatch.get(key) ?? {
          productId: m.product_id,
          batchId: m.batch_id,
          batch: b?.batch_number ?? '',
          expiry: b?.expiry_date
            ? `${b.expiry_date.slice(5, 7)}/${b.expiry_date.slice(0, 4)}`
            : '',
          store: 0,
          pharmacy: 0,
        }
        if (m.location === 'store') cur.store += m.quantity
        else cur.pharmacy += m.quantity
        byProdBatch.set(key, cur)
      }
    }
    const openedByProduct = new Map<
      string,
      {
        batchId: string
        batch: string
        expiry: string
        store: number
        pharmacy: number
      }[]
    >()
    for (const entry of byProdBatch.values()) {
      const list = openedByProduct.get(entry.productId) ?? []
      list.push(entry)
      openedByProduct.set(entry.productId, list)
    }
    const smallestPriceByProd = new Map<string, number | null>()
    const packSizeByProd = new Map<string, number>()
    for (const u of units) {
      if (!u.active) continue
      if (u.size === 1) {
        smallestPriceByProd.set(u.product_id, u.selling_price)
      } else if (u.size > 1 && !packSizeByProd.has(u.product_id)) {
        packSizeByProd.set(u.product_id, u.size)
      }
    }
    return products
      .filter((p) => p.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((product) => {
        const hasStoreMovements = hasStoreMovByProd.has(product.id)
        const hasPharmacyMovements = hasPharmMovByProd.has(product.id)
        const live = liveByProd.get(product.id) ?? { store: 0, pharmacy: 0 }
        return {
          product,
          price: smallestPriceByProd.get(product.id) ?? null,
          packSize: packSizeByProd.get(product.id) ?? null,
          hasStoreMovements,
          hasPharmacyMovements,
          storeQty: live.store,
          pharmacyQty: live.pharmacy,
          needsCount: !hasStoreMovements && !hasPharmacyMovements,
          openingDocId: openingDocByProd.get(product.id) ?? null,
          opened: openedByProduct.get(product.id) ?? [],
        }
      })
  }, [normalized, valid])
}

export interface StockRequestViewRow {
  id: string
  request: StockRequestRecord
  askedByName: string
  closedByName: string | null
  lines: Array<{
    product_id: string
    name: string
    unitName: string
    quantity: number
    storeQty: number
    pharmacyQty: number
  }>
  sentLines: Array<{
    product_id: string
    name: string
    quantity: number
  }>
}

export function useStockRequests(
  code: string,
  options: { openOnly?: boolean; includeRecentDay?: boolean } = {},
): StockRequestViewRow[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const openOnly = Boolean(options.openOnly)
  const includeRecentDay = options.includeRecentDay !== false

  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    const rawReqs = openOnly
      ? await db.stock_requests.where('status').equals('open').toArray()
      : await db.stock_requests.toArray()

    const filtered = rawReqs.filter((r) => {
      if (r.status === 'open') return true
      if (openOnly) return false
      if (!includeRecentDay) return true
      return (r.closed_at ?? r.created_at) >= cutoffIso
    })
    if (filtered.length === 0) return []

    filtered.sort((a, b) => b.asked_at.localeCompare(a.asked_at))

    const productIds = Array.from(
      new Set(filtered.flatMap((r) => r.lines.map((l) => l.product_id))),
    )
    const docIds = filtered
      .map((r) => r.document_id)
      .filter((x): x is string => Boolean(x))

    const [productsRaw, staffRows, liveByProd, movs] = await Promise.all([
      productIds.length > 0 ? db.products.bulkGet(productIds) : [],
      db.staff.toArray(),
      productIds.length > 0
        ? computeLiveStockByProduct(db, productIds)
        : Promise.resolve(
            new Map<string, { store: number; pharmacy: number }>(),
          ),
      docIds.length > 0
        ? db.stock_movements.where('document_id').anyOf(docIds).toArray()
        : Promise.resolve([] as StockMovementRecord[]),
    ])

    const prodById = new Map<string, ProductRecord>()
    for (const p of productsRaw) {
      if (p) prodById.set(p.id, p)
    }
    const staffById = new Map<string, StaffRecord>(
      staffRows.map((s) => [s.id, s]),
    )
    const sentByDoc = new Map<string, Map<string, number>>()
    for (const m of movs) {
      if (!m.document_id || m.kind !== 'transfer' || m.quantity <= 0) continue
      const map = sentByDoc.get(m.document_id) ?? new Map<string, number>()
      map.set(m.product_id, (map.get(m.product_id) ?? 0) + m.quantity)
      sentByDoc.set(m.document_id, map)
    }

    return filtered.map((req) => {
      const sentMap = req.document_id ? sentByDoc.get(req.document_id) : null
      const sentLines = sentMap
        ? Array.from(sentMap.entries()).map(([pid, qty]) => {
            const p = prodById.get(pid)
            return {
              product_id: pid,
              name: p
                ? [p.name, p.strength].filter(Boolean).join(' ')
                : pid.slice(0, 6),
              quantity: qty,
            }
          })
        : []
      return {
        id: req.id,
        request: req,
        askedByName: staffById.get(req.asked_by)?.full_name ?? '—',
        closedByName: req.closed_by
          ? (staffById.get(req.closed_by)?.full_name ?? '—')
          : null,
        lines: req.lines.map((l) => {
          const p = prodById.get(l.product_id)
          const live = liveByProd.get(l.product_id) ?? {
            store: 0,
            pharmacy: 0,
          }
          return {
            product_id: l.product_id,
            name: p
              ? [p.name, p.strength].filter(Boolean).join(' ')
              : l.product_id.slice(0, 6),
            unitName: p?.smallest_unit_name ?? '',
            quantity: l.quantity,
            storeQty: live.store,
            pharmacyQty: live.pharmacy,
          }
        }),
        sentLines,
      }
    })
  }, [normalized, valid, openOnly, includeRecentDay])

  return data ?? []
}

export interface AskStoreProductOption {
  id: string
  product: ProductRecord
  units: ProductUnitRecord[]
  storeQty: number
  pharmacyQty: number
  outInPharmacyInStore: boolean
}

export function useAskStoreProducts(
  code: string,
  rawQuery: string,
): { items: AskStoreProductOption[]; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const query = rawQuery.trim().toLowerCase()

  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const [products, units, liveByProd] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      computeLiveStockByProduct(db),
    ])
    const unitsByProd = new Map<string, ProductUnitRecord[]>()
    for (const u of units) {
      if (!u.active) continue
      const list = unitsByProd.get(u.product_id) ?? []
      list.push(u)
      unitsByProd.set(u.product_id, list)
    }

    const items: AskStoreProductOption[] = []
    for (const p of products) {
      if (!p.active) continue
      if (query) {
        if (
          !matchesAllWords(
            `${p.name} ${p.strength ?? ''} ${p.form ?? ''} ${p.category}`,
            query,
          )
        ) {
          continue
        }
      }
      const live = liveByProd.get(p.id) ?? { store: 0, pharmacy: 0 }
      const pUnits = (unitsByProd.get(p.id) ?? []).sort(
        (a, b) => a.size - b.size,
      )
      items.push({
        id: p.id,
        product: p,
        units: pUnits,
        storeQty: live.store,
        pharmacyQty: live.pharmacy,
        outInPharmacyInStore: live.pharmacy <= 0 && live.store > 0,
      })
    }

    items.sort((a, b) => {
      if (a.outInPharmacyInStore !== b.outInPharmacyInStore) {
        return a.outInPharmacyInStore ? -1 : 1
      }
      return a.product.name.localeCompare(b.product.name)
    })
    return items
  }, [normalized, valid, query])

  return { items: data ?? [], loading: data === undefined }
}

export interface DeliveryListRow {
  id: string
  doc: StockDocumentRecord
  productCount: number
  enteredByName: string
  fixCount: number
}

export function useStockDeliveries(
  code: string,
  rawQuery: string,
): { rows: DeliveryListRow[]; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const query = rawQuery.trim().toLowerCase()

  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const [docs, staffRows] = await Promise.all([
      db.stock_documents.toArray(),
      db.staff.toArray(),
    ])
    const deliveries = docs.filter((d) => d.kind === 'delivery')
    const fixDocs = docs.filter((d) => d.kind === 'fix_delivery')
    const fixCountByOrig = new Map<string, number>()
    for (const fd of fixDocs) {
      if (fd.fixes_document_id) {
        fixCountByOrig.set(
          fd.fixes_document_id,
          (fixCountByOrig.get(fd.fixes_document_id) ?? 0) + 1,
        )
      }
    }

    const filtered = deliveries.filter((d) => {
      if (!query) return true
      const hay =
        `${d.supplier ?? ''} ${d.supplier_invoice ?? ''} ${d.doc_date}`.toLowerCase()
      return hay.includes(query)
    })
    if (filtered.length === 0) return []
    filtered.sort((a, b) => {
      const dc = b.doc_date.localeCompare(a.doc_date)
      return dc !== 0 ? dc : b.created_at.localeCompare(a.created_at)
    })

    const docIds = filtered.map((d) => d.id)
    const movs = await db.stock_movements
      .where('document_id')
      .anyOf(docIds)
      .toArray()
    const prodSetByDoc = new Map<string, Set<string>>()
    for (const m of movs) {
      if (!m.document_id) continue
      const set = prodSetByDoc.get(m.document_id) ?? new Set<string>()
      set.add(m.product_id)
      prodSetByDoc.set(m.document_id, set)
    }

    const staffById = new Map<string, StaffRecord>(
      staffRows.map((s) => [s.id, s]),
    )
    return filtered.map((doc) => ({
      id: doc.id,
      doc,
      productCount: prodSetByDoc.get(doc.id)?.size ?? 0,
      enteredByName: staffById.get(doc.created_by)?.full_name ?? '—',
      fixCount: fixCountByOrig.get(doc.id) ?? 0,
    }))
  }, [normalized, valid, query])

  return { rows: data ?? [], loading: data === undefined }
}

export interface DeliveryLineEffective {
  key: string
  product_id: string
  productName: string
  smallestUnitName: string
  batch_id: string
  batch_number: string | null
  expiry_date: string | null
  originalQty: number
  currentQty: number
  unit_cost: number | null
  cost_unit_name: string | null
  cost_unit_size: number | null
}

export function useDeliveryDetail(code: string, documentId: string) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(documentId)

  return useLiveQuery(async () => {
    if (!valid) return null
    const db = getHospitalDb(normalized)
    const doc = await db.stock_documents.get(documentId)
    if (!doc) return null

    const [allDocs, staffRows] = await Promise.all([
      db.stock_documents.toArray(),
      db.staff.toArray(),
    ])
    const fixDocs = allDocs
      .filter(
        (d) => d.kind === 'fix_delivery' && d.fixes_document_id === doc.id,
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at))

    const relevantDocIds = [doc.id, ...fixDocs.map((f) => f.id)]
    const movs = await db.stock_movements
      .where('document_id')
      .anyOf(relevantDocIds)
      .toArray()

    const productIds = Array.from(new Set(movs.map((m) => m.product_id)))
    const batchIds = Array.from(new Set(movs.map((m) => m.batch_id)))
    const [productsRaw, batchesRaw] = await Promise.all([
      productIds.length > 0 ? db.products.bulkGet(productIds) : [],
      batchIds.length > 0 ? db.batches.bulkGet(batchIds) : [],
    ])
    const prodById = new Map<string, ProductRecord>()
    for (const p of productsRaw) if (p) prodById.set(p.id, p)
    const batchById = new Map<string, BatchRecord>()
    for (const b of batchesRaw) if (b) batchById.set(b.id, b)
    const staffById = new Map<string, StaffRecord>(
      staffRows.map((s) => [s.id, s]),
    )

    const linesMap = new Map<string, DeliveryLineEffective>()
    for (const m of movs) {
      const key = `${m.product_id}:${m.batch_id}`
      const p = prodById.get(m.product_id)
      const b = batchById.get(m.batch_id)
      const existing = linesMap.get(key) ?? {
        key,
        product_id: m.product_id,
        productName: p
          ? [p.name, p.strength].filter(Boolean).join(' ')
          : m.product_id.slice(0, 6),
        smallestUnitName: p?.smallest_unit_name ?? '',
        batch_id: m.batch_id,
        batch_number: b?.batch_number ?? null,
        expiry_date: b?.expiry_date ?? null,
        originalQty: 0,
        currentQty: 0,
        unit_cost: m.unit_cost ?? b?.unit_cost ?? null,
        cost_unit_name: m.cost_unit_name ?? b?.cost_unit_name ?? null,
        cost_unit_size: m.cost_unit_size ?? b?.cost_unit_size ?? null,
      }
      if (m.document_id === doc.id) {
        existing.originalQty += m.quantity
      }
      existing.currentQty += m.quantity
      if (m.unit_cost !== undefined && m.unit_cost !== null) {
        existing.unit_cost = m.unit_cost
        existing.cost_unit_name = m.cost_unit_name ?? existing.cost_unit_name
        existing.cost_unit_size = m.cost_unit_size ?? existing.cost_unit_size
      }
      linesMap.set(key, existing)
    }

    const fixes = fixDocs.map((fd) => ({
      doc: fd,
      byName: staffById.get(fd.created_by)?.full_name ?? '—',
      movements: movs
        .filter((m) => m.document_id === fd.id)
        .map((m) => {
          const p = prodById.get(m.product_id)
          const b = batchById.get(m.batch_id)
          return {
            movement: m,
            productName: p
              ? [p.name, p.strength].filter(Boolean).join(' ')
              : m.product_id.slice(0, 6),
            batchNumber: b?.batch_number ?? '—',
          }
        }),
    }))

    return {
      doc,
      enteredByName: staffById.get(doc.created_by)?.full_name ?? '—',
      lines: Array.from(linesMap.values()),
      fixes,
    }
  }, [normalized, valid, documentId])
}

export interface PharmacyShiftProductRow {
  id: string
  productId: string
  name: string
  unitName: string
  givenOut: number
  takenBack: number
  removed: number
  reasons: string[]
}

export function usePharmacyShiftData(
  code: string,
  clinicId: string,
  staffId: string | null | undefined,
  deviceId: string | null | undefined,
) {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) &&
    Boolean(clinicId) &&
    Boolean(staffId) &&
    Boolean(deviceId)
  const data = useLiveQuery(async () => {
    if (!valid || !staffId || !deviceId) return null
    const db = getHospitalDb(normalized)
    const [shifts, movements, products, docs] = await Promise.all([
      db.pharmacy_shifts
        .where('clinic_id')
        .equals(clinicId)
        .and((s) => s.pharmacist_id === staffId)
        .toArray(),
      db.stock_movements
        .where('clinic_id')
        .equals(clinicId)
        .and((m) => m.location === 'pharmacy' && m.created_by === staffId)
        .toArray(),
      db.products.where('clinic_id').equals(clinicId).toArray(),
      db.stock_documents.where('clinic_id').equals(clinicId).toArray(),
    ])
    // Item 11: Use the latest shift closed by this pharmacist (any computer so a second
    // computer does not re-list work already closed), or fall back to 24 hours ago.
    shifts.sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    const lastShift = shifts[0] ?? null
    const twentyFourHoursAgoIso = new Date(
      Date.now() - 24 * 60 * 60 * 1000,
    ).toISOString()
    const sinceIso = lastShift?.closed_at ?? twentyFourHoursAgoIso
    const prodById = new Map(products.map((p) => [p.id, p]))
    const docById = new Map(docs.map((d) => [d.id, d]))
    const rowMap = new Map<string, PharmacyShiftProductRow>()
    let periodFrom: string | null = null

    for (const m of movements) {
      if (sinceIso && m.created_at <= sinceIso) continue
      if (
        m.kind !== 'dispense' &&
        m.kind !== 'return' &&
        m.kind !== 'removed'
      ) {
        continue
      }
      if (m.kind === 'removed') {
        const doc = m.document_id ? docById.get(m.document_id) : undefined
        if (doc && doc.created_by !== staffId) continue
      }
      if (!periodFrom || m.created_at < periodFrom) {
        periodFrom = m.created_at
      }
      const p = prodById.get(m.product_id)
      const cur = rowMap.get(m.product_id) ?? {
        id: m.product_id,
        productId: m.product_id,
        name: p ? [p.name, p.strength].filter(Boolean).join(' ') : m.product_id,
        unitName: p?.smallest_unit_name ?? '',
        givenOut: 0,
        takenBack: 0,
        removed: 0,
        reasons: [],
      }
      if (m.kind === 'dispense') cur.givenOut += Math.abs(m.quantity)
      else if (m.kind === 'return') cur.takenBack += Math.abs(m.quantity)
      else if (m.kind === 'removed') {
        cur.removed += Math.abs(m.quantity)
        if (m.reason && !cur.reasons.includes(m.reason)) {
          cur.reasons.push(m.reason)
        }
      }
      rowMap.set(m.product_id, cur)
    }

    const rows = Array.from(rowMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    )
    return {
      rows,
      periodFrom,
      lastShift,
      hasActivity: rows.length > 0,
    }
  }, [normalized, valid, clinicId, staffId, deviceId])
  return { data: data ?? null, loading: valid && data === undefined }
}

export function useLastPharmacyShiftNote(code: string, clinicId: string) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  return useLiveQuery(async () => {
    if (!valid) return null
    const db = getHospitalDb(normalized)
    const [shifts, staff] = await Promise.all([
      db.pharmacy_shifts.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    const withNote = shifts
      .filter((s) => s.note && Date.parse(s.closed_at) >= cutoff)
      .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    const latest = withNote[0]
    if (!latest) return null
    const staffById = new Map(staff.map((s) => [s.id, s.full_name]))
    return {
      id: latest.id,
      note: latest.note!,
      closedAt: latest.closed_at,
      pharmacistName: staffById.get(latest.pharmacist_id) ?? '—',
    }
  }, [normalized, valid, clinicId])
}

export function useCountThisWeek(
  code: string,
  clinicId: string,
  location: StockLocation,
) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  return useLiveQuery(async () => {
    if (!valid) return [] as { id: string; name: string }[]
    const db = getHospitalDb(normalized)
    const [products, countLines, movements, batches] = await Promise.all([
      db.products.where('clinic_id').equals(clinicId).toArray(),
      db.stock_count_lines.where('clinic_id').equals(clinicId).toArray(),
      db.stock_movements.where('clinic_id').equals(clinicId).toArray(),
      db.batches.where('clinic_id').equals(clinicId).toArray(),
    ])
    const nowMs = Date.now()
    const cutoff30 = nowMs - 30 * 24 * 60 * 60 * 1000
    const cutoff90 = nowMs - 90 * 24 * 60 * 60 * 1000
    const batchCostById = new Map<string, number>()
    for (const b of batches) {
      if (b.unit_cost !== null && b.cost_unit_size && b.cost_unit_size > 0) {
        batchCostById.set(b.id, b.unit_cost / b.cost_unit_size)
      }
    }
    const lastCountByProd = new Map<string, string>()
    const hadDiff90ByProd = new Set<string>()
    for (const cl of countLines) {
      if (cl.location !== location) continue
      const prev = lastCountByProd.get(cl.product_id)
      if (!prev || cl.created_at > prev) {
        lastCountByProd.set(cl.product_id, cl.created_at)
      }
      if (
        cl.counted_quantity !== cl.expected_quantity &&
        Date.parse(cl.created_at) >= cutoff90
      ) {
        hadDiff90ByProd.add(cl.product_id)
      }
    }
    const valueMoved30ByProd = new Map<string, number>()
    for (const m of movements) {
      if (m.location !== location) continue
      if (
        m.kind === 'count' &&
        m.quantity !== 0 &&
        Date.parse(m.created_at) >= cutoff90
      ) {
        hadDiff90ByProd.add(m.product_id)
      }
      if (m.kind === 'count') {
        const prev = lastCountByProd.get(m.product_id)
        if (!prev || m.created_at > prev) {
          lastCountByProd.set(m.product_id, m.created_at)
        }
      }
      if (Date.parse(m.created_at) >= cutoff30) {
        const cost = batchCostById.get(m.batch_id) ?? 1
        valueMoved30ByProd.set(
          m.product_id,
          (valueMoved30ByProd.get(m.product_id) ?? 0) +
            Math.abs(m.quantity) * cost,
        )
      }
    }
    const activeProds = products.filter((p) => p.active !== false)
    const prodNameById = new Map(
      activeProds.map((p) => [
        p.id,
        [p.name, p.strength].filter(Boolean).join(' '),
      ]),
    )
    const pickedIds = pickProductsToCountThisWeek(
      activeProds.map((p) => ({
        productId: p.id,
        lastCountedAt: lastCountByProd.get(p.id) ?? null,
        valueMoved30d: valueMoved30ByProd.get(p.id) ?? 0,
        hadDiff90d: hadDiff90ByProd.has(p.id),
      })),
      nowMs,
    )
    return pickedIds.map((id) => ({ id, name: prodNameById.get(id) ?? id }))
  }, [normalized, valid, clinicId, location])
}

export interface PendingPharmacyTransfer {
  documentId: string
  docDate: string
  createdAt: string
  createdBy: string
  senderName: string
  senderSameAsViewer: boolean
  isSoloBothRoles: boolean
  lines: Array<{
    productId: string
    batchId: string
    name: string
    batchNumber: string
    sentQuantity: number
  }>
}

export function usePendingTransfersForPharmacy(
  code: string,
  clinicId: string,
  currentStaffId: string,
) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  return useLiveQuery(async (): Promise<PendingPharmacyTransfer[]> => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const [docs, movements, products, batches, staff] = await Promise.all([
      db.stock_documents
        .where('clinic_id')
        .equals(clinicId)
        .and(
          (d) =>
            d.kind === 'transfer' &&
            d.location === 'pharmacy' &&
            !d.transfer_confirmed_at,
        )
        .toArray(),
      db.stock_movements.where('clinic_id').equals(clinicId).toArray(),
      db.products.where('clinic_id').equals(clinicId).toArray(),
      db.batches.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])
    if (docs.length === 0) return []
    const prodById = new Map(products.map((p) => [p.id, p]))
    const batchById = new Map(batches.map((b) => [b.id, b]))
    const staffById = new Map(staff.map((s) => [s.id, s]))
    const activePharmacists = staff.filter(
      (s) => s.active !== false && s.roles.includes('pharmacist'),
    )
    const isSoloBoth =
      activePharmacists.length === 1 &&
      activePharmacists[0].roles.includes('storekeeper')
    const movsByDoc = new Map<string, StockMovementRecord[]>()
    for (const m of movements) {
      if (
        !m.document_id ||
        m.kind !== 'transfer' ||
        m.location !== 'pharmacy'
      ) {
        continue
      }
      const list = movsByDoc.get(m.document_id) ?? []
      list.push(m)
      movsByDoc.set(m.document_id, list)
    }
    return docs
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((d) => {
        const lineMovs = movsByDoc.get(d.id) ?? []
        const agg = new Map<
          string,
          { productId: string; batchId: string; sentQuantity: number }
        >()
        for (const m of lineMovs) {
          if (m.quantity <= 0) continue
          const key = `${m.product_id}:${m.batch_id}`
          const prev = agg.get(key)
          if (prev) prev.sentQuantity += m.quantity
          else {
            agg.set(key, {
              productId: m.product_id,
              batchId: m.batch_id,
              sentQuantity: m.quantity,
            })
          }
        }
        const lines = Array.from(agg.values()).map((a) => {
          const p = prodById.get(a.productId)
          const b = batchById.get(a.batchId)
          return {
            ...a,
            name: p
              ? [p.name, p.strength].filter(Boolean).join(' ')
              : a.productId,
            batchNumber: b?.batch_number ?? '—',
          }
        })
        return {
          documentId: d.id,
          docDate: d.doc_date,
          createdAt: d.created_at,
          createdBy: d.created_by,
          senderName: staffById.get(d.created_by)?.full_name ?? '—',
          senderSameAsViewer: Boolean(
            currentStaffId && d.created_by === currentStaffId,
          ),
          isSoloBothRoles:
            isSoloBoth && d.created_by === activePharmacists[0]?.id,
          lines,
        }
      })
      .filter((t) => t.lines.length > 0)
  }, [normalized, valid, clinicId, currentStaffId])
}

/** What the pharmacy holds of one drug now, in its smallest unit. */
export async function readPharmacyStock(
  code: string,
  productId: string,
): Promise<number> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const live = await computeLiveStockByProduct(db, [productId])
  return live.get(productId)?.pharmacy ?? 0
}
