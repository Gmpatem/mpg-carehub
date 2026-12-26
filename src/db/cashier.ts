import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeDraftsChanges } from '@/db/database'
import { loadRoomSoFar, withRoomSoFar } from '@/db/roomSoFar'
import { searchPatients } from '@/db/patients'
import { computeLiveStockByProduct } from '@/db/stock'
import { backfillVisitTotalsIfPending } from '@/db/visitTotals'
import type {
  BillItemRecord,
  CashClosingRecord,
  DeviceRecord,
  DispenseRecord,
  PatientRecord,
  PaymentRecord,
  PaymentRequestRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ServiceRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { hospitalDayRangeUtcIso } from '@/lib/format'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeLine,
  type RoomChargeRule,
} from '@/rules/admission'
import {
  comparePaymentsOrder,
  computeCashClosingPreview,
  computeVisitSummaryRecord,
  isVisitOpenForBilling,
  isWalkInVisibleInLists,
  type CashClosingPreview,
} from '@/rules/cashier'
import { pickScannedProductUnit } from '@/rules/stock'
import { matchesAllWords, normalizePatientSearchText } from '@/rules/patients'

export interface CashierTodayBillRow {
  visit_id: string
  visit: VisitRecord
  patient: PatientRecord | null
  receipt_number: string | null
  totals: VisitTotalsRecord
  has_pending: boolean
  has_rejected: boolean
  has_waiting_payment_request?: boolean
}

export function useCashierTodayBills(
  code: string,
  clinicId: string,
  timeZone?: string | null,
  limit = 500,
): { rows: CashierTodayBillRow[]; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)

  useEffect(() => {
    if (!valid) return
    void backfillVisitTotalsIfPending(normalized)
  }, [normalized, valid])

  const result = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const now = new Date()
    const { startIso, endIso } = hospitalDayRangeUtcIso(now, timeZone)
    const { startIso: yesterdayStartIso } = hospitalDayRangeUtcIso(
      new Date(now.getTime() - 86_400_000),
      timeZone,
    )

    const totalsList = await db.visit_totals
      .where('[clinic_id+last_activity_at]')
      .between([clinicId, yesterdayStartIso], [clinicId, endIso], true, true)
      .reverse()
      .limit(limit + 50)
      .toArray()

    if (totalsList.length === 0) return []

    const visitIds = totalsList.map((t) => t.visit_id)
    const [visitsRaw, marksRaw, waitingReqRows] = await Promise.all([
      db.visits.bulkGet(visitIds),
      db.pending_marks.where('record_id').anyOf(visitIds).toArray(),
      db.payment_requests
        .where('clinic_id')
        .equals(clinicId)
        .filter((r) => r.state === 'waiting')
        .toArray(),
    ])
    const waitingVisitIds = new Set(waitingReqRows.map((r) => r.visit_id))
    const visits = visitsRaw.filter((v): v is VisitRecord => Boolean(v))
    const visitById = new Map(visits.map((v) => [v.id, v]))

    const patientIds = Array.from(
      new Set(
        visits
          .map((v) => v.patient_id)
          .filter((id): id is string => Boolean(id)),
      ),
    )
    const walkInVisitIds = visits.filter((v) => v.is_walk_in).map((v) => v.id)
    const [patientsRaw, walkInPayments] = await Promise.all([
      patientIds.length > 0 ? db.patients.bulkGet(patientIds) : [],
      walkInVisitIds.length > 0
        ? db.payments.where('visit_id').anyOf(walkInVisitIds).toArray()
        : [],
    ])

    const patientById = new Map<string, PatientRecord>()
    for (const p of patientsRaw) {
      if (p) patientById.set(p.id, p)
    }

    const firstReceiptByVisit = new Map<string, string>()
    for (const p of walkInPayments) {
      if (p.kind === 'payment' || p.kind === 'deposit') {
        if (!firstReceiptByVisit.has(p.visit_id)) {
          firstReceiptByVisit.set(p.visit_id, p.receipt_number)
        }
      }
    }

    const pendingVisitIds = new Set<string>()
    const rejectedVisitIds = new Set<string>()
    for (const m of marksRaw) {
      if (m.table !== 'visits') continue
      if (m.status === 'rejected') rejectedVisitIds.add(m.record_id)
      else pendingVisitIds.add(m.record_id)
    }

    const roomSoFar = await loadRoomSoFar(db, visits)
    const rows: CashierTodayBillRow[] = []
    for (const saved of totalsList) {
      if (rows.length >= limit) break
      const totals = withRoomSoFar(saved, roomSoFar.get(saved.visit_id))
      const visit = visitById.get(totals.visit_id)
      if (!visit) continue
      const isToday = totals.last_activity_at >= startIso
      if (!isToday) {
        if (!(
          visit.is_walk_in &&
          totals.paid <= 0 &&
          isWalkInVisibleInLists(visit, totals.paid, now, timeZone)
        )) {
          continue
        }
      } else if (!isWalkInVisibleInLists(visit, totals.paid, now, timeZone)) {
        continue
      }
      rows.push({
        visit_id: visit.id,
        visit,
        patient: visit.patient_id
          ? (patientById.get(visit.patient_id) ?? null)
          : null,
        receipt_number: visit.is_walk_in
          ? (firstReceiptByVisit.get(visit.id) ?? null)
          : null,
        totals,
        has_pending: pendingVisitIds.has(visit.id),
        has_rejected: rejectedVisitIds.has(visit.id),
        has_waiting_payment_request: waitingVisitIds.has(visit.id),
      })
    }
    return rows
  }, [normalized, valid, clinicId, timeZone, limit])

  return { rows: result ?? [], loading: result === undefined }
}

export interface UnfinishedBillDraftInfo {
  draftKey: string
  visitId: string
  itemCount: number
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

export interface CashierSearchPatientHit {
  patient: PatientRecord
  openVisitId: string | null
  balance: number
}

export interface CashierSearchReceiptHit {
  payment: PaymentRecord | null
  visit: VisitRecord
  patient: PatientRecord | null
  totals: VisitTotalsRecord | null
}

export function useCashierSearch(
  code: string,
  clinicId: string,
  rawQuery: string,
  timeZone?: string | null,
): {
  patients: CashierSearchPatientHit[]
  receipts: CashierSearchReceiptHit[]
  loading: boolean
} {
  const normalized = normalizeHospitalCode(code)
  const query = rawQuery.trim()
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && query.length > 0

  const result = useLiveQuery(async () => {
    if (!valid) return { patients: [], receipts: [] }
    const db = getHospitalDb(normalized)

    const upperQ = query.toUpperCase()
    const [patientRows, matchingPayments, matchingVisits] = await Promise.all([
      searchPatients(normalized, query, 20),
      db.payments
        .where('receipt_number')
        .between(upperQ, `${upperQ}\uffff`, true, true)
        .limit(20)
        .toArray(),
      /^V-?\d/i.test(query)
        ? db.visits
            .where('visit_number')
            .between(upperQ, `${upperQ}\uffff`, true, true)
            .limit(10)
            .toArray()
        : Promise.resolve([] as VisitRecord[]),
    ])

    const filteredPayments = matchingPayments.filter(
      (p) => p.clinic_id === clinicId,
    )
    const pVisitIds = Array.from(
      new Set([
        ...filteredPayments.map((p) => p.visit_id),
        ...matchingVisits
          .filter((v) => v.clinic_id === clinicId)
          .map((v) => v.id),
      ]),
    )

    const patientIds = patientRows.map((p) => p.id)
    const [ptVisits, rVisitsRaw, rTotalsRaw] = await Promise.all([
      patientIds.length > 0
        ? db.visits.where('patient_id').anyOf(patientIds).toArray()
        : [],
      pVisitIds.length > 0 ? db.visits.bulkGet(pVisitIds) : [],
      pVisitIds.length > 0 ? db.visit_totals.bulkGet(pVisitIds) : [],
    ])

    const ptVisitIds = ptVisits.map((v) => v.id)
    const ptTotalsRaw =
      ptVisitIds.length > 0 ? await db.visit_totals.bulkGet(ptVisitIds) : []
    const searchRoomSoFar = await loadRoomSoFar(db, [
      ...ptVisits,
      ...rVisitsRaw.flatMap((v) => (v ? [v] : [])),
    ])
    const ptTotalsMap = new Map<string, VisitTotalsRecord>()
    for (const t of ptTotalsRaw) {
      if (t) {
        ptTotalsMap.set(
          t.visit_id,
          withRoomSoFar(t, searchRoomSoFar.get(t.visit_id)),
        )
      }
    }

    const rVisitMap = new Map<string, VisitRecord>()
    const extraPatientIds = new Set<string>()
    for (const v of rVisitsRaw) {
      if (!v) continue
      rVisitMap.set(v.id, v)
      if (v.patient_id) extraPatientIds.add(v.patient_id)
    }
    const extraPatientsRaw =
      extraPatientIds.size > 0
        ? await db.patients.bulkGet(Array.from(extraPatientIds))
        : []
    const extraPatientMap = new Map<string, PatientRecord>()
    for (const p of extraPatientsRaw) {
      if (p) extraPatientMap.set(p.id, p)
    }
    const rTotalsMap = new Map<string, VisitTotalsRecord>()
    for (const t of rTotalsRaw) {
      if (t) rTotalsMap.set(t.visit_id, t)
    }
    const missingTotalVisitIds = pVisitIds.filter((id) => !rTotalsMap.has(id))
    if (missingTotalVisitIds.length > 0) {
      const [mItems, mPays] = await Promise.all([
        db.bill_items.where('visit_id').anyOf(missingTotalVisitIds).toArray(),
        db.payments.where('visit_id').anyOf(missingTotalVisitIds).toArray(),
      ])
      const itemsByV = new Map<string, BillItemRecord[]>()
      const paysByV = new Map<string, PaymentRecord[]>()
      for (const it of mItems) {
        const list = itemsByV.get(it.visit_id) ?? []
        list.push(it)
        itemsByV.set(it.visit_id, list)
      }
      for (const p of mPays) {
        const list = paysByV.get(p.visit_id) ?? []
        list.push(p)
        paysByV.set(p.visit_id, list)
      }
      for (const id of missingTotalVisitIds) {
        const v = rVisitMap.get(id)
        if (!v) continue
        rTotalsMap.set(id, {
          ...computeVisitSummaryRecord(
            v,
            itemsByV.get(id) ?? [],
            paysByV.get(id) ?? [],
          ),
          clinic_id: v.clinic_id,
          patient_id: v.patient_id,
        })
      }
    }

    for (const [id, tot] of rTotalsMap) {
      rTotalsMap.set(id, withRoomSoFar(tot, searchRoomSoFar.get(id)))
    }

    const patients: CashierSearchPatientHit[] = patientRows.map((patient) => {
      const visitsForPt = ptVisits
        .filter((v) => v.patient_id === patient.id)
        .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
      let balance = 0
      let openVisitId: string | null = null
      for (const v of visitsForPt) {
        const tot = ptTotalsMap.get(v.id)
        if (tot) balance += tot.balance
        if (
          !openVisitId &&
          isVisitOpenForBilling(v, new Date(), timeZone) &&
          (tot?.balance ?? 0) >= 0
        ) {
          openVisitId = v.id
        }
      }
      return { patient, openVisitId, balance }
    })

    const receipts: CashierSearchReceiptHit[] = []
    const seenVisitIds = new Set<string>()
    for (const payment of filteredPayments) {
      const visit = rVisitMap.get(payment.visit_id)
      if (!visit) continue
      seenVisitIds.add(visit.id)
      receipts.push({
        payment,
        visit,
        patient: visit.patient_id
          ? (extraPatientMap.get(visit.patient_id) ?? null)
          : null,
        totals: rTotalsMap.get(visit.id) ?? null,
      })
    }
    for (const visit of matchingVisits) {
      if (visit.clinic_id !== clinicId || seenVisitIds.has(visit.id)) continue
      seenVisitIds.add(visit.id)
      receipts.push({
        payment: null,
        visit,
        patient: visit.patient_id
          ? (extraPatientMap.get(visit.patient_id) ?? null)
          : null,
        totals: rTotalsMap.get(visit.id) ?? null,
      })
    }

    return { patients, receipts }
  }, [normalized, valid, clinicId, query, timeZone])

  return {
    patients: result?.patients ?? [],
    receipts: result?.receipts ?? [],
    loading: valid && result === undefined,
  }
}

export function useQuickAddItems(
  code: string,
  clinicId: string,
  maxItems = 5,
  onlyProducts = false,
): CatalogBillItemOption[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  const cacheKey = `quick-add:${onlyProducts ? 'emergency' : 'bill'}`
  const todayKey = new Date().toISOString().slice(0, 10)

  const result = useLiveQuery(async (): Promise<CatalogBillItemOption[]> => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const cached = await db.device_settings.get(cacheKey)
    if (
      cached &&
      typeof cached.value === 'object' &&
      cached.value !== null &&
      (cached.value as { day?: string }).day === todayKey &&
      Array.isArray((cached.value as { items?: unknown }).items)
    ) {
      return (cached.value as { items: CatalogBillItemOption[] }).items.slice(
        0,
        maxItems,
      )
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const recentLines = await db.bill_items
      .where('clinic_id')
      .equals(clinicId)
      .reverse()
      .limit(500)
      .toArray()

    const counts = new Map<
      string,
      { kind: 'service' | 'product'; id: string; count: number }
    >()
    for (const line of recentLines) {
      if (line.cancelled_at || line.created_at < thirtyDaysAgo) continue
      if (line.kind === 'service' && !onlyProducts && line.service_id) {
        const k = `s:${line.service_id}`
        const cur = counts.get(k) ?? {
          kind: 'service',
          id: line.service_id,
          count: 0,
        }
        cur.count += 1
        counts.set(k, cur)
      } else if (line.kind === 'product' && line.product_id) {
        const k = `p:${line.product_id}`
        const cur = counts.get(k) ?? {
          kind: 'product',
          id: line.product_id,
          count: 0,
        }
        cur.count += 1
        counts.set(k, cur)
      }
    }

    const ranked = Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, maxItems)

    const items: CatalogBillItemOption[] = []
    for (const entry of ranked) {
      if (entry.kind === 'service') {
        const svc = await db.services.get(entry.id)
        if (!svc || !svc.active || svc.price === null) continue
        items.push({
          key: `service:${svc.id}`,
          kind: 'service',
          serviceId: svc.id,
          productId: null,
          name: svc.name,
          displayLabel: svc.name,
          unitName: 'unit',
          unitSize: 1,
          price: svc.price,
          pharmacyStockSmallest: null,
          smallestUnitName: 'unit',
          category: svc.category,
        })
      } else {
        const prod = await db.products.get(entry.id)
        if (!prod || !prod.active) continue
        const units = await db.product_units
          .where('product_id')
          .equals(prod.id)
          .toArray()
        const smallest = units.find((u) => u.size === 1) ?? units[0]
        if (!smallest || smallest.selling_price === null) continue
        items.push({
          key: `product:${prod.id}:${smallest.id}`,
          kind: 'product',
          serviceId: null,
          productId: prod.id,
          name: prod.name,
          displayLabel: prod.name,
          unitName: smallest.name,
          unitSize: smallest.size,
          price: smallest.selling_price,
          pharmacyStockSmallest: null,
          smallestUnitName: smallest.name,
          category: prod.category,
          unitId: smallest.id,
          units,
        })
      }
    }

    if (items.length === 0) {
      if (!onlyProducts) {
        const services = await db.services
          .where('clinic_id')
          .equals(clinicId)
          .filter((s) => s.active && s.price !== null && s.category !== 'room')
          .limit(maxItems)
          .toArray()
        for (const svc of services) {
          items.push({
            key: `service:${svc.id}`,
            kind: 'service',
            serviceId: svc.id,
            productId: null,
            name: svc.name,
            displayLabel: svc.name,
            unitName: 'unit',
            unitSize: 1,
            price: svc.price,
            pharmacyStockSmallest: null,
            smallestUnitName: 'unit',
            category: svc.category,
          })
        }
      } else {
        const prods = await db.products
          .where('clinic_id')
          .equals(clinicId)
          .filter((p) => p.active)
          .limit(maxItems)
          .toArray()
        for (const prod of prods) {
          const units = await db.product_units
            .where('product_id')
            .equals(prod.id)
            .toArray()
          const smallest = units.find((u) => u.size === 1) ?? units[0]
          if (!smallest) continue
          items.push({
            key: `product:${prod.id}:${smallest.id}`,
            kind: 'product',
            serviceId: null,
            productId: prod.id,
            name: prod.name,
            displayLabel: prod.name,
            unitName: smallest.name,
            unitSize: smallest.size,
            price: smallest.selling_price,
            pharmacyStockSmallest: null,
            smallestUnitName: smallest.name,
            category: prod.category,
            unitId: smallest.id,
            units,
          })
        }
      }
    }

    await db.device_settings
      .put({ key: cacheKey, value: { day: todayKey, items } })
      .catch(() => undefined)
    return items.slice(0, maxItems)
  }, [normalized, valid, clinicId, maxItems, onlyProducts, cacheKey, todayKey])

  return result ?? []
}

export interface ClosingPaymentLine {
  id: string
  taken_at: string
  receipt_number: string
  patientLabel: string
  method: string
  kind: PaymentRecord['kind']
  amount: number
  reason: string | null
}

export function useClosingPayments(
  code: string,
  clinicId: string,
  closingId: string | null | undefined,
): ClosingPaymentLine[] {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(closingId)

  const result = useLiveQuery(async (): Promise<ClosingPaymentLine[]> => {
    if (!valid || !closingId) return []
    const db = getHospitalDb(normalized)
    const pays = await db.payments
      .where('clinic_id')
      .equals(clinicId)
      .filter((p) => p.closing_id === closingId)
      .toArray()
    pays.sort(comparePaymentsOrder)
    if (pays.length === 0) return []
    const visitIds = Array.from(new Set(pays.map((p) => p.visit_id)))
    const visits = await db.visits.bulkGet(visitIds)
    const visitMap = new Map(
      visits.filter((v): v is VisitRecord => Boolean(v)).map((v) => [v.id, v]),
    )
    const ptIds = Array.from(
      new Set(
        Array.from(visitMap.values())
          .map((v) => v.patient_id)
          .filter((id): id is string => Boolean(id)),
      ),
    )
    const pts = ptIds.length > 0 ? await db.patients.bulkGet(ptIds) : []
    const ptMap = new Map(
      pts.filter((p): p is PatientRecord => Boolean(p)).map((p) => [p.id, p]),
    )
    return pays.map((p) => {
      const v = visitMap.get(p.visit_id)
      const pt = v?.patient_id ? ptMap.get(v.patient_id) : undefined
      return {
        id: p.id,
        taken_at: p.taken_at,
        receipt_number: p.receipt_number,
        patientLabel: v?.is_walk_in
          ? v.buyer_name?.trim() || 'Walk-in'
          : pt?.full_name || v?.visit_number || '—',
        method: p.method,
        kind: p.kind,
        amount: p.amount,
        reason: p.reason,
      }
    })
  }, [normalized, valid, clinicId, closingId])

  return result ?? []
}

export interface EarlierVisitRow {
  visit: VisitRecord
  total: number
  paid: number
  balance: number
  status: VisitTotalsRecord['status']
}

export function useEarlierVisitsForPatient(
  code: string,
  patientId: string | null | undefined,
  excludeVisitId: string,
  limit = 10,
): EarlierVisitRow[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(patientId)
  const result = useLiveQuery(async (): Promise<EarlierVisitRow[]> => {
    if (!valid || !patientId) return []
    const db = getHospitalDb(normalized)
    const visits = await db.visits
      .where('patient_id')
      .equals(patientId)
      .toArray()
    const filtered = visits
      .filter((v) => v.id !== excludeVisitId)
      .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
      .slice(0, limit)
    if (filtered.length === 0) return []
    const [totals, roomSoFar] = await Promise.all([
      db.visit_totals.bulkGet(filtered.map((v) => v.id)),
      loadRoomSoFar(db, filtered),
    ])
    return filtered.map((visit, idx) => {
      const saved = totals[idx]
      const tot = saved
        ? withRoomSoFar(saved, roomSoFar.get(visit.id))
        : undefined
      return {
        visit,
        total: tot?.total ?? 0,
        paid: tot?.paid ?? 0,
        balance: tot?.balance ?? 0,
        status: tot?.status ?? 'unpaid',
      }
    })
  }, [normalized, valid, patientId, excludeVisitId, limit])
  return result ?? []
}

export async function findLatestOpenVisitForPatient(
  code: string,
  patientId: string,
  timeZone?: string | null,
): Promise<VisitRecord | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const visits = await db.visits.where('patient_id').equals(patientId).toArray()
  const now = new Date()
  const open = visits
    .filter((v) => isVisitOpenForBilling(v, now, timeZone))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
  return open[0] ?? null
}

export interface PrintBillSnapshot {
  visit: VisitRecord
  patient: PatientRecord | null
  billItems: BillItemRecord[]
  payments: PaymentRecord[]
  totals: VisitTotalsRecord
  roomLines: RoomChargeLine[]
  staffNames: Record<string, string>
}

export async function readBillSnapshotForPrint(
  code: string,
  visitId: string,
): Promise<PrintBillSnapshot | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const visit = await db.visits.get(visitId)
  if (!visit) return null
  const isCurrentlyAdmitted = Boolean(visit.admitted_at && !visit.discharged_at)
  const hasAdmission = Boolean(visit.admitted_at)
  const [patient, billItems, payments, cachedTotals, clinic, bedStays] =
    await Promise.all([
      visit.patient_id ? db.patients.get(visit.patient_id) : undefined,
      db.bill_items.where('visit_id').equals(visitId).toArray(),
      db.payments.where('visit_id').equals(visitId).toArray(),
      db.visit_totals.get(visitId),
      hasAdmission ? db.clinics.get(visit.clinic_id) : undefined,
      hasAdmission
        ? db.bed_stays.where('visit_id').equals(visitId).toArray()
        : Promise.resolve([]),
    ])
  billItems.sort((a, b) => a.created_at.localeCompare(b.created_at))
  payments.sort(comparePaymentsOrder)

  let roomLines: RoomChargeLine[] = []
  let roomSoFarTotal = 0
  if (hasAdmission && visit.admitted_at && bedStays.length > 0) {
    const roomServiceIds = Array.from(
      new Set(bedStays.map((s) => s.room_service_id)),
    )
    const roomServices =
      roomServiceIds.length > 0 ? await db.services.bulkGet(roomServiceIds) : []
    const roomNameById = new Map<string, string>()
    for (const svc of roomServices) {
      if (svc) roomNameById.set(svc.id, svc.name)
    }
    const charges = computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: isCurrentlyAdmitted
        ? new Date().toISOString()
        : (visit.discharged_at ?? new Date().toISOString()),
      rule: (visit.room_charge_rule ??
        clinic?.room_charge_rule ??
        'per_night') as RoomChargeRule,
      timeZone: clinic?.time_zone,
      bedStays: bedStays.map((s) => ({
        ...s,
        room_name: roomNameById.get(s.room_service_id) ?? '',
      })),
    })
    roomLines = charges.lines
    if (isCurrentlyAdmitted) {
      roomSoFarTotal = charges.totalAmount
    }
  }

  const baseTotals: VisitTotalsRecord = cachedTotals ?? {
    ...computeVisitSummaryRecord(visit, billItems, payments),
    clinic_id: visit.clinic_id,
    patient_id: visit.patient_id,
  }
  const combined = computeBillTotalsWithRoom({
    savedTotal: baseTotals.total,
    paid: baseTotals.paid,
    roomSoFarTotal,
  })
  const totals: VisitTotalsRecord = {
    ...baseTotals,
    total: combined.total,
    paid: combined.paid,
    balance: combined.balance,
    status: combined.status,
  }

  const staffIds = Array.from(
    new Set([
      visit.created_by,
      ...billItems.map((i) => i.created_by),
      ...payments.map((p) => p.created_by),
    ]),
  )
  const staffRows = staffIds.length > 0 ? await db.staff.bulkGet(staffIds) : []
  const staffNames: Record<string, string> = {}
  for (const s of staffRows) {
    if (s) staffNames[s.id] = s.full_name
  }
  return {
    visit,
    patient: patient ?? null,
    billItems,
    payments,
    totals,
    roomLines,
    staffNames,
  }
}

export interface BillDetailData {
  visit: VisitRecord | null
  patient: PatientRecord | null
  billItems: BillItemRecord[]
  payments: PaymentRecord[]
  dispenses: DispenseRecord[]
  totals: VisitTotalsRecord | null
  olderDebtTotal: number
  olderDebtVisitCount: number
  oldestDebtVisitId: string | null
  staffNames: Record<string, string>
  pendingItemIds: Set<string>
  rejectedItemIds: Set<string>
  pendingPaymentIds: Set<string>
  rejectedPaymentIds: Set<string>
  visitPending: boolean
  visitRejected: boolean
  deviceNumbers: Record<string, number>
  dispensedBatchesByItemId: Record<string, string>
}

export interface PendingBillPatientInfo {
  patient: PatientRecord | null
  olderDebtTotal: number
  olderDebtVisitCount: number
  oldestDebtVisitId: string | null
}

export function usePendingBillPatientInfo(
  code: string,
  clinicId: string,
  patientId: string | null | undefined,
): PendingBillPatientInfo | null {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(patientId)
  const result =
    useLiveQuery(async (): Promise<PendingBillPatientInfo | null> => {
      if (!valid || !patientId) return null
      const db = getHospitalDb(normalized)
      const [pt, otherVisits] = await Promise.all([
        db.patients.get(patientId),
        db.visits.where('patient_id').equals(patientId).toArray(),
      ])
      const vIds = otherVisits.map((v) => v.id)
      const totals = vIds.length > 0 ? await db.visit_totals.bulkGet(vIds) : []
      const roomSoFar = await loadRoomSoFar(db, otherVisits)
      let olderDebtTotal = 0
      let olderDebtVisitCount = 0
      let oldestDebtVisitId: string | null = null
      let oldestDebtDate = ''
      for (let i = 0; i < otherVisits.length; i += 1) {
        const saved = totals[i]
        const tot = saved
          ? withRoomSoFar(saved, roomSoFar.get(saved.visit_id))
          : undefined
        if (tot && tot.balance > 0) {
          olderDebtTotal += tot.balance
          olderDebtVisitCount += 1
          if (!oldestDebtDate || otherVisits[i].opened_at < oldestDebtDate) {
            oldestDebtDate = otherVisits[i].opened_at
            oldestDebtVisitId = otherVisits[i].id
          }
        }
      }
      return {
        patient: pt ?? null,
        olderDebtTotal,
        olderDebtVisitCount,
        oldestDebtVisitId,
      }
    }, [normalized, valid, clinicId, patientId])
  return result ?? null
}

export function useBillDetail(
  code: string,
  clinicId: string,
  visitId: string | null | undefined,
): { data: BillDetailData | null; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(visitId)

  const result = useLiveQuery(async (): Promise<BillDetailData | null> => {
    if (!valid || !visitId) return null
    const db = getHospitalDb(normalized)
    const visit = await db.visits.get(visitId)
    if (!visit || visit.clinic_id !== clinicId) {
      return {
        visit: null,
        patient: null,
        billItems: [],
        payments: [],
        dispenses: [],
        totals: null,
        olderDebtTotal: 0,
        olderDebtVisitCount: 0,
        oldestDebtVisitId: null,
        staffNames: {},
        pendingItemIds: new Set(),
        rejectedItemIds: new Set(),
        pendingPaymentIds: new Set(),
        rejectedPaymentIds: new Set(),
        visitPending: false,
        visitRejected: false,
        deviceNumbers: {},
        dispensedBatchesByItemId: {},
      }
    }

    const [patient, billItems, payments, dispenses, cachedTotals, otherVisits] =
      await Promise.all([
        visit.patient_id ? db.patients.get(visit.patient_id) : undefined,
        db.bill_items.where('visit_id').equals(visitId).toArray(),
        db.payments.where('visit_id').equals(visitId).toArray(),
        db.dispenses.where('visit_id').equals(visitId).toArray(),
        db.visit_totals.get(visitId),
        visit.patient_id
          ? db.visits.where('patient_id').equals(visit.patient_id).toArray()
          : [],
      ])

    billItems.sort((a, b) => a.created_at.localeCompare(b.created_at))
    payments.sort(comparePaymentsOrder)

    const computed =
      cachedTotals ??
      ({
        ...computeVisitSummaryRecord(visit, billItems, payments),
        clinic_id: visit.clinic_id,
        patient_id: visit.patient_id,
      } satisfies VisitTotalsRecord)

    // Older debt across other visits for this patient
    const otherVisitIds = otherVisits
      .filter((v) => v.id !== visitId)
      .map((v) => v.id)
    let olderDebtTotal = 0
    let olderDebtVisitCount = 0
    let oldestDebtVisitId: string | null = null
    let oldestDebtDate = ''
    if (otherVisitIds.length > 0) {
      const otherTotals = await db.visit_totals.bulkGet(otherVisitIds)
      const otherVisitById = new Map(otherVisits.map((v) => [v.id, v]))
      const roomSoFar = await loadRoomSoFar(
        db,
        otherVisits.filter((v) => v.id !== visitId),
      )
      for (const saved of otherTotals) {
        const tot = saved
          ? withRoomSoFar(saved, roomSoFar.get(saved.visit_id))
          : undefined
        if (tot && tot.balance > 0) {
          olderDebtTotal += tot.balance
          olderDebtVisitCount += 1
          const ov = otherVisitById.get(tot.visit_id)
          if (ov && (!oldestDebtDate || ov.opened_at < oldestDebtDate)) {
            oldestDebtDate = ov.opened_at
            oldestDebtVisitId = ov.id
          }
        }
      }
    }

    const markIds = [
      visitId,
      ...billItems.map((i) => i.id),
      ...payments.map((p) => p.id),
    ]
    const staffIds = Array.from(
      new Set([
        visit.created_by,
        ...billItems.map((i) => i.created_by),
        ...billItems
          .map((i) => i.cancelled_by)
          .filter((x): x is string => Boolean(x)),
        ...payments.map((p) => p.created_by),
      ]),
    )
    const deviceIds = Array.from(
      new Set(payments.map((p) => p.device_id).filter(Boolean)),
    )

    const [marks, staffRows, deviceRows] = await Promise.all([
      db.pending_marks.where('record_id').anyOf(markIds).toArray(),
      staffIds.length > 0 ? db.staff.bulkGet(staffIds) : [],
      deviceIds.length > 0 ? db.devices.bulkGet(deviceIds) : [],
    ])

    const pendingItemIds = new Set<string>()
    const rejectedItemIds = new Set<string>()
    const pendingPaymentIds = new Set<string>()
    const rejectedPaymentIds = new Set<string>()
    let visitPending = false
    let visitRejected = false

    for (const m of marks) {
      if (m.table === 'visits' && m.record_id === visitId) {
        if (m.status === 'rejected') visitRejected = true
        else visitPending = true
      } else if (m.table === 'bill_items') {
        if (m.status === 'rejected') rejectedItemIds.add(m.record_id)
        else pendingItemIds.add(m.record_id)
      } else if (m.table === 'payments') {
        if (m.status === 'rejected') rejectedPaymentIds.add(m.record_id)
        else pendingPaymentIds.add(m.record_id)
      }
    }

    const staffNames: Record<string, string> = {}
    for (const s of staffRows) {
      if (s) staffNames[s.id] = s.full_name
    }
    const deviceNumbers: Record<string, number> = {}
    for (const d of deviceRows) {
      if (d) deviceNumbers[d.id] = d.device_number
    }

    const dispensedBatchesByItemId: Record<string, string> = {}
    const dispenseIds = dispenses
      .filter((d) => d.kind === 'dispense')
      .map((d) => d.id)
    if (dispenseIds.length > 0) {
      const movs = await db.stock_movements
        .where('dispense_id')
        .anyOf(dispenseIds)
        .toArray()
      const batchIds = Array.from(new Set(movs.map((m) => m.batch_id)))
      const batchRows =
        batchIds.length > 0 ? await db.batches.bulkGet(batchIds) : []
      const batchNameById = new Map<string, string>()
      for (const b of batchRows) {
        if (b?.batch_number) batchNameById.set(b.id, b.batch_number)
      }
      const dispenseById = new Map(dispenses.map((d) => [d.id, d]))
      const labelsByItem = new Map<string, Set<string>>()
      for (const m of movs) {
        if (m.kind !== 'dispense' || !m.dispense_id) continue
        const disp = dispenseById.get(m.dispense_id)
        const bName = batchNameById.get(m.batch_id)
        if (!disp || !bName) continue
        const set = labelsByItem.get(disp.bill_item_id) ?? new Set<string>()
        set.add(bName)
        labelsByItem.set(disp.bill_item_id, set)
      }
      for (const [itemId, set] of labelsByItem) {
        dispensedBatchesByItemId[itemId] = Array.from(set).join(', ')
      }
    }

    return {
      visit,
      patient: patient ?? null,
      billItems,
      payments,
      dispenses,
      totals: computed,
      olderDebtTotal,
      olderDebtVisitCount,
      oldestDebtVisitId,
      staffNames,
      pendingItemIds,
      rejectedItemIds,
      pendingPaymentIds,
      rejectedPaymentIds,
      visitPending,
      visitRejected,
      deviceNumbers,
      dispensedBatchesByItemId,
    }
  }, [normalized, valid, clinicId, visitId])

  return { data: result ?? null, loading: valid && result === undefined }
}

export interface CatalogBillItemOption {
  key: string
  kind: 'service' | 'product'
  serviceId: string | null
  productId: string | null
  name: string
  displayLabel: string
  unitName: string
  unitSize: number
  price: number | null
  pharmacyStockSmallest: number | null
  smallestUnitName: string
  category: string
  unitId?: string
  units?: ProductUnitRecord[]
}

export function useCatalogSearchForBill(
  code: string,
  clinicId: string,
  rawQuery: string,
  options: { onlyProducts?: boolean; limit?: number } = {},
): { options: CatalogBillItemOption[]; resolvedQuery: string } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  const queryNorm = normalizePatientSearchText(rawQuery)
  const limit = options.limit ?? 30
  const onlyProducts = Boolean(options.onlyProducts)

  const result = useLiveQuery(async (): Promise<{
    options: CatalogBillItemOption[]
    resolvedQuery: string
  }> => {
    if (!valid) return { options: [], resolvedQuery: rawQuery }
    const db = getHospitalDb(normalized)
    const out: CatalogBillItemOption[] = []

    if (!onlyProducts) {
      const services = await db.services
        .where('clinic_id')
        .equals(clinicId)
        .and((s: ServiceRecord) => s.active)
        .toArray()
      for (const s of services) {
        if (
          queryNorm &&
          !matchesAllWords(`${s.name} ${s.category}`, queryNorm)
        ) {
          continue
        }
        out.push({
          key: `svc:${s.id}`,
          kind: 'service',
          serviceId: s.id,
          productId: null,
          name: s.name,
          displayLabel: s.name,
          unitName: 'service',
          unitSize: 1,
          price: s.price,
          pharmacyStockSmallest: null,
          smallestUnitName: '',
          category: s.category,
        })
      }
    }

    const products = await db.products
      .where('clinic_id')
      .equals(clinicId)
      .and((p: ProductRecord) => p.active)
      .toArray()
    const matchedProducts = products.filter((p) => {
      if (!queryNorm) return true
      return matchesAllWords(
        `${p.name} ${p.strength ?? ''} ${p.form ?? ''} ${p.category}`,
        queryNorm,
      )
    })

    const sliceProducts = matchedProducts.slice(0, limit)
    if (sliceProducts.length > 0) {
      const pIds = sliceProducts.map((p) => p.id)
      const [units, liveByProduct] = await Promise.all([
        db.product_units.where('product_id').anyOf(pIds).toArray(),
        computeLiveStockByProduct(db, pIds),
      ])

      const unitsByProduct = new Map<string, ProductUnitRecord[]>()
      for (const u of units) {
        if (!u.active) continue
        const list = unitsByProduct.get(u.product_id) ?? []
        list.push(u)
        unitsByProduct.set(u.product_id, list)
      }

      for (const p of sliceProducts) {
        const pUnits = (unitsByProduct.get(p.id) ?? []).sort(
          (a, b) => a.size - b.size,
        )
        const baseName = [p.name, p.strength].filter(Boolean).join(' ')
        const stockQty = liveByProduct.get(p.id)?.pharmacy ?? 0
        for (const u of pUnits) {
          out.push({
            key: `prd:${p.id}:${u.id}`,
            kind: 'product',
            serviceId: null,
            productId: p.id,
            name: baseName,
            displayLabel: `${baseName}, ${u.name}${u.size > 1 ? ` (${u.size})` : ''}`,
            unitName: u.name,
            unitSize: u.size,
            price: u.selling_price,
            pharmacyStockSmallest: stockQty,
            smallestUnitName: p.smallest_unit_name,
            category: p.category,
            unitId: u.id,
            units: pUnits,
          })
        }
      }
    }

    return { options: out.slice(0, limit), resolvedQuery: rawQuery }
  }, [normalized, valid, clinicId, rawQuery, queryNorm, onlyProducts, limit])

  return result ?? { options: [], resolvedQuery: '' }
}

export async function findProductOptionByBarcode(
  code: string,
  clinicId: string,
  barcode: string,
): Promise<CatalogBillItemOption | null> {
  const cleanCode = barcode.trim()
  if (!cleanCode) return null
  const db = getHospitalDb(normalizeHospitalCode(code))
  const link = await db.product_barcodes
    .where('code')
    .equals(cleanCode)
    .and(
      (b: ProductBarcodeRecord) =>
        b.clinic_id === clinicId && b.active === true,
    )
    .first()
  if (!link) return null

  const [product, allUnits, liveByProduct] = await Promise.all([
    db.products.get(link.product_id),
    db.product_units.where('product_id').equals(link.product_id).toArray(),
    computeLiveStockByProduct(db, [link.product_id]),
  ])
  if (!product) return null
  const activeUnits = allUnits.filter((u) => u.active)
  const unit = pickScannedProductUnit(activeUnits, link.unit_id)
  if (!unit) return null
  const stockQty = liveByProduct.get(link.product_id)?.pharmacy ?? 0
  const baseName = [product.name, product.strength].filter(Boolean).join(' ')
  return {
    key: `prd:${product.id}:${unit.id}`,
    kind: 'product',
    serviceId: null,
    productId: product.id,
    name: baseName,
    displayLabel: `${baseName}, ${unit.name}${unit.size > 1 ? ` (${unit.size})` : ''}`,
    unitName: unit.name,
    unitSize: unit.size,
    price: unit.selling_price,
    pharmacyStockSmallest: stockQty,
    smallestUnitName: product.smallest_unit_name,
    category: product.category,
    unitId: unit.id,
    units: [...activeUnits].sort((a, b) => a.size - b.size),
  }
}

export interface CashClosingViewData {
  preview: CashClosingPreview
  otherDeviceLabels: string[]
  lastClosing: CashClosingRecord | null
  openCount: number
}

export function useCashClosingData(
  code: string,
  clinicId: string,
  staffId: string | null | undefined,
  deviceId: string | null | undefined,
  clinicMethods: readonly string[],
): { data: CashClosingViewData | null; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) &&
    Boolean(clinicId) &&
    Boolean(staffId) &&
    Boolean(deviceId)

  const methodsKey = clinicMethods.join(',')
  const result = useLiveQuery(async () => {
    if (!valid || !staffId || !deviceId) return null
    const db = getHospitalDb(normalized)
    const [allPayments, closings] = await Promise.all([
      db.payments.where('clinic_id').equals(clinicId).toArray(),
      db.cash_closings
        .where('clinic_id')
        .equals(clinicId)
        .and((c) => c.cashier_id === staffId && c.device_id === deviceId)
        .toArray(),
    ])

    const preview = computeCashClosingPreview(
      allPayments,
      staffId,
      deviceId,
      clinicMethods,
    )

    let otherDeviceLabels: string[] = []
    if (preview.otherDeviceIdsWithOpenPayments.length > 0) {
      const devices = await db.devices.bulkGet(
        preview.otherDeviceIdsWithOpenPayments,
      )
      otherDeviceLabels = devices
        .filter((d): d is DeviceRecord => Boolean(d))
        .map((d) => d.label)
    }

    closings.sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    return {
      preview,
      otherDeviceLabels,
      lastClosing: closings[0] ?? null,
      openCount: preview.paymentIdsToClose.length,
    }
  }, [normalized, valid, clinicId, staffId, deviceId, methodsKey])

  return { data: result ?? null, loading: valid && result === undefined }
}

export interface CashierRecentClosingRow {
  id: string
  closing: CashClosingRecord
  effectiveHandover: import('@/db/types').CashHandoverRecord | null
  receivedByName: string | null
  waitingHandover: boolean
  beforeHandoverStart: boolean
}

export function useCashierRecentClosings(
  code: string,
  clinic: import('@/db/types').ClinicRecord | undefined,
  staffId: string | null | undefined,
  limit = 10,
): CashierRecentClosingRow[] {
  const normalized = normalizeHospitalCode(code)
  const clinicId = clinic?.id ?? ''
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(staffId)

  const rows = useLiveQuery(async () => {
    if (!valid || !staffId || !clinic) return []
    const db = getHospitalDb(normalized)
    const [closings, handovers, staffList] = await Promise.all([
      db.cash_closings
        .where('clinic_id')
        .equals(clinicId)
        .and((c) => c.cashier_id === staffId)
        .toArray(),
      db.cash_handovers.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])
    closings.sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    const recent = closings.slice(0, limit)
    const byClosing = new Map<
      string,
      import('@/db/types').CashHandoverRecord[]
    >()
    for (const h of handovers) {
      const list = byClosing.get(h.closing_id) ?? []
      list.push(h)
      byClosing.set(h.closing_id, list)
    }
    const staffNames = new Map(staffList.map((s) => [s.id, s.full_name]))
    const { resolveEffectiveHandover, isClosingWaitingHandover } =
      await import('@/rules/reports')
    return recent.map((c) => {
      const hs = byClosing.get(c.id) ?? []
      const eff = resolveEffectiveHandover(hs)
      const beforeStart = Boolean(
        clinic.cash_handover_from && c.closed_at < clinic.cash_handover_from,
      )
      return {
        id: c.id,
        closing: c,
        effectiveHandover: eff,
        receivedByName: eff ? (staffNames.get(eff.received_by) ?? '—') : null,
        waitingHandover: isClosingWaitingHandover(c, clinic, hs),
        beforeHandoverStart: beforeStart,
      }
    })
  }, [
    normalized,
    valid,
    clinicId,
    staffId,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
    limit,
  ])

  return rows ?? []
}

export function useVisitPaymentRequests(
  code: string,
  visitId: string,
): PaymentRequestRecord[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(visitId)
  const rows = useLiveQuery(async () => {
    if (!valid) return []
    const list = await getHospitalDb(normalized)
      .payment_requests.where('visit_id')
      .equals(visitId)
      .toArray()
    list.sort((a, b) => b.asked_at.localeCompare(a.asked_at))
    return list
  }, [normalized, valid, visitId])
  return rows ?? []
}

export function useWaitingPaymentRequestsCount(
  code: string,
  clinicId: string,
  staffId: string,
): number {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId) && Boolean(staffId)
  const count = useLiveQuery(async () => {
    if (!valid) return 0
    return getHospitalDb(normalized)
      .payment_requests.where('clinic_id')
      .equals(clinicId)
      .filter((r) => r.asked_by === staffId && r.state === 'waiting')
      .count()
  }, [normalized, valid, clinicId, staffId])
  return count ?? 0
}
