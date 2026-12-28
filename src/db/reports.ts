import { stockReportMovementValue } from '@/rules/reports'
import Dexie from 'dexie'
import { resolveUnitSellingPrice } from '@/rules/stock'
import { useLiveQuery } from 'dexie-react-hooks'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type {
  CashClosingRecord,
  CashHandoverRecord,
  ClinicRecord,
  DeviceRecord,
  IssueRecord,
  PatientRecord,
  PaymentRecord,
  PharmacyShiftRecord,
  StaffRecord,
  SyncStateMeta,
  VisitRecord,
} from '@/db/types'
import { datePartsInTimeZone, hospitalDayRangeUtcIso } from '@/lib/format'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'
import { shouldCountVisitInReports } from '@/rules/cashier'
import {
  computeDayMoneyReport,
  computeDebtsReport,
  computeMonthMoneyReport,
  computeNotClosedYetRows,
  computeStockReportSummary,
  daysInMonthKey,
  isClosingWaitingHandover,
  monthKeyFromDateKey,
  resolveEffectiveHandover,
  shiftDateKey,
  shiftMonthKey,
  type DayMoneyReport,
  type DebtsReportSummary,
  type MonthMoneyReport,
  type NotClosedYetRow,
  type ReportBillItemInput,
  type ReportPaymentInput,
  type StockReportSummary,
} from '@/rules/reports'

function dateKeyRangeUtcIso(
  fromDateKey: string,
  toDateKey: string,
  timeZone?: string | null,
): { startIso: string; endIso: string } {
  const fromDate = new Date(`${fromDateKey}T12:00:00Z`)
  const toDate = new Date(`${toDateKey}T12:00:00Z`)
  // Use hospitalDayRangeUtcIso on noon UTC of each dateKey (safe for UTC-11..UTC+12)
  const { startIso } = hospitalDayRangeUtcIso(fromDate, timeZone)
  const { endIso } = hospitalDayRangeUtcIso(toDate, timeZone)
  return { startIso, endIso }
}

function monthRangeUtcIso(
  monthKey: string,
  timeZone?: string | null,
): { startIso: string; endIso: string } {
  const days = daysInMonthKey(monthKey)
  if (days.length === 0) {
    return hospitalDayRangeUtcIso(new Date(), timeZone)
  }
  return dateKeyRangeUtcIso(days[0]!, days[days.length - 1]!, timeZone)
}

async function loadMoneyInputsForRange(
  hospitalCode: string,
  clinicId: string,
  fromDateKey: string,
  toDateKey: string,
  timeZone: string | null,
) {
  const db = getHospitalDb(hospitalCode)
  const { startIso, endIso } = dateKeyRangeUtcIso(
    fromDateKey,
    toDateKey,
    timeZone,
  )

  const [
    createdItems,
    givenItems,
    dischargedVisits,
    paymentsInRange,
    services,
    staffList,
  ] = await Promise.all([
    db.bill_items
      .where('created_at')
      .between(startIso, endIso, true, true)
      .toArray(),
    db.bill_items
      .where('given_at')
      .between(startIso, endIso, true, true)
      .toArray(),
    db.visits
      .where('discharged_at')
      .between(startIso, endIso, true, true)
      .toArray(),
    db.payments
      .where('taken_at')
      .between(startIso, endIso, true, true)
      .toArray(),
    db.services.where('clinic_id').equals(clinicId).toArray(),
    db.staff.where('clinic_id').equals(clinicId).toArray(),
  ])

  const dischargedIds = dischargedVisits
    .filter((v) => v.clinic_id === clinicId)
    .map((v) => v.id)
  const roomItems =
    dischargedIds.length > 0
      ? (
          await db.bill_items.where('visit_id').anyOf(dischargedIds).toArray()
        ).filter((it) => it.kind === 'room')
      : []

  const itemMap = new Map<string, ReportBillItemInput>()
  for (const it of [...createdItems, ...givenItems, ...roomItems]) {
    if (it.clinic_id !== clinicId) continue
    itemMap.set(it.id, it)
  }

  // Include minus lines that take back items in range, plus originals of minus lines in range
  const inRangeIds = Array.from(itemMap.keys())
  const [childReturns, parentRefs] = await Promise.all([
    inRangeIds.length > 0
      ? db.bill_items.where('takes_back_item_id').anyOf(inRangeIds).toArray()
      : Promise.resolve([]),
    (async () => {
      const parentIds = Array.from(
        new Set(
          Array.from(itemMap.values())
            .map((i) => i.takes_back_item_id)
            .filter((x): x is string => Boolean(x) && !itemMap.has(x!)),
        ),
      )
      return parentIds.length > 0 ? db.bill_items.bulkGet(parentIds) : []
    })(),
  ])

  const itemLookup = new Map<string, ReportBillItemInput>(itemMap)
  for (const child of childReturns) {
    if (child.clinic_id === clinicId) {
      itemMap.set(child.id, child)
      itemLookup.set(child.id, child)
    }
  }
  for (const parent of parentRefs) {
    if (parent && parent.clinic_id === clinicId) {
      itemLookup.set(parent.id, parent)
    }
  }

  // Load any missing visits needed for room discharge dates
  const neededVisitIds = new Set<string>()
  for (const it of itemLookup.values()) {
    if (it.kind === 'room') neededVisitIds.add(it.visit_id)
  }
  const visitDischargedAtById = new Map<string, string | null>()
  for (const v of dischargedVisits) {
    visitDischargedAtById.set(v.id, v.discharged_at)
  }
  const missingVisitIds = Array.from(neededVisitIds).filter(
    (id) => !visitDischargedAtById.has(id),
  )
  if (missingVisitIds.length > 0) {
    const extraVisits = await db.visits.bulkGet(missingVisitIds)
    for (const v of extraVisits) {
      if (v) visitDischargedAtById.set(v.id, v.discharged_at)
    }
  }

  // Load original payments referenced by corrections (for cashier attribution)
  const paymentMap = new Map<string, PaymentRecord>()
  for (const p of paymentsInRange) {
    if (p.clinic_id === clinicId) paymentMap.set(p.id, p)
  }
  const paymentLookup = new Map<string, ReportPaymentInput>(paymentMap)
  let toFetchParentIds = Array.from(
    new Set(
      Array.from(paymentMap.values())
        .map((p) => p.corrects_payment_id)
        .filter((x): x is string => Boolean(x) && !paymentLookup.has(x!)),
    ),
  )
  for (let depth = 0; depth < 5 && toFetchParentIds.length > 0; depth++) {
    const parents = await db.payments.bulkGet(toFetchParentIds)
    const nextIds: string[] = []
    for (const p of parents) {
      if (!p || p.clinic_id !== clinicId) continue
      paymentLookup.set(p.id, p)
      if (p.corrects_payment_id && !paymentLookup.has(p.corrects_payment_id)) {
        nextIds.push(p.corrects_payment_id)
      }
    }
    toFetchParentIds = Array.from(new Set(nextIds))
  }

  // Resolve visit & patient info for refund rows
  const refundVisitIds = Array.from(
    new Set(
      Array.from(paymentMap.values())
        .filter((p) => p.kind === 'refund')
        .map((p) => p.visit_id),
    ),
  )
  const refundVisits =
    refundVisitIds.length > 0 ? await db.visits.bulkGet(refundVisitIds) : []
  const refundPatientIds = Array.from(
    new Set(
      refundVisits
        .filter((v): v is VisitRecord => Boolean(v?.patient_id))
        .map((v) => v.patient_id!),
    ),
  )
  const refundPatients =
    refundPatientIds.length > 0
      ? await db.patients.bulkGet(refundPatientIds)
      : []

  const patientById = new Map<string, PatientRecord>()
  for (const pt of refundPatients) {
    if (pt) patientById.set(pt.id, pt)
  }
  const visitMetaById = new Map<
    string,
    { visitNumber: string; patientName: string; patientId: string | null }
  >()
  for (const v of refundVisits) {
    if (!v) continue
    const pt = v.patient_id ? patientById.get(v.patient_id) : undefined
    visitMetaById.set(v.id, {
      visitNumber: v.visit_number,
      patientName: pt?.full_name || v.buyer_name || v.visit_number,
      patientId: v.patient_id,
    })
  }

  // Exclude bill items from unpaid walk-in lists (Item 12)
  const allItemVisitIds = Array.from(
    new Set(Array.from(itemMap.values()).map((it) => it.visit_id)),
  )
  if (allItemVisitIds.length > 0) {
    const [itemVisits, itemTotals] = await Promise.all([
      db.visits.bulkGet(allItemVisitIds),
      db.visit_totals.bulkGet(allItemVisitIds),
    ])
    const unpaidWalkInIds = new Set<string>()
    for (let i = 0; i < allItemVisitIds.length; i += 1) {
      const v = itemVisits[i]
      const tot = itemTotals[i]
      if (v && !shouldCountVisitInReports(v, tot?.paid ?? 0)) {
        unpaidWalkInIds.add(v.id)
      }
    }
    if (unpaidWalkInIds.size > 0) {
      for (const [id, it] of itemMap) {
        if (unpaidWalkInIds.has(it.visit_id)) {
          itemMap.delete(id)
        }
      }
    }
  }

  const serviceCategoryById = new Map(services.map((s) => [s.id, s.category]))
  const staffNameById = new Map(staffList.map((s) => [s.id, s.full_name]))

  return {
    billItems: Array.from(itemMap.values()),
    payments: Array.from(paymentMap.values()),
    itemLookup,
    paymentLookup,
    serviceCategoryById,
    visitDischargedAtById,
    staffNameById,
    staffList,
    visitMetaById,
  }
}

export function useMoneyReportData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  mode: 'day' | 'month',
  anchorDateKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
  const monthKey = monthKeyFromDateKey(anchorDateKey)

  const data = useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const rangeFrom = mode === 'day' ? anchorDateKey : `${monthKey}-01`
    const rangeTo =
      mode === 'day'
        ? anchorDateKey
        : (daysInMonthKey(monthKey).slice(-1)[0] ?? anchorDateKey)

    const inputs = await loadMoneyInputsForRange(
      code,
      clinicId,
      rangeFrom,
      rangeTo,
      timeZone,
    )

    if (mode === 'day') {
      const report: DayMoneyReport = computeDayMoneyReport({
        dayKey: anchorDateKey,
        billItems: inputs.billItems,
        payments: inputs.payments,
        serviceCategoryById: inputs.serviceCategoryById,
        visitDischargedAtById: inputs.visitDischargedAtById,
        paymentsByIdLookup: inputs.paymentLookup,
        billItemsByIdLookup: inputs.itemLookup,
        timeZone,
      })
      return {
        mode: 'day' as const,
        dayReport: report,
        monthReport: null as MonthMoneyReport | null,
        staffNameById: inputs.staffNameById,
        visitMetaById: inputs.visitMetaById,
      }
    }

    const report: MonthMoneyReport = computeMonthMoneyReport({
      monthKey,
      billItems: inputs.billItems,
      payments: inputs.payments,
      serviceCategoryById: inputs.serviceCategoryById,
      visitDischargedAtById: inputs.visitDischargedAtById,
      paymentsByIdLookup: inputs.paymentLookup,
      billItemsByIdLookup: inputs.itemLookup,
      timeZone,
    })
    return {
      mode: 'month' as const,
      dayReport: null as DayMoneyReport | null,
      monthReport: report,
      staffNameById: inputs.staffNameById,
      visitMetaById: inputs.visitMetaById,
    }
  }, [code, clinicId, mode, anchorDateKey, monthKey, timeZone])

  return { data: data ?? null, loading: data === undefined }
}

async function loadDebtsSummary(
  hospitalCode: string,
  clinic: ClinicRecord,
  todayDateKey: string,
): Promise<{
  summary: DebtsReportSummary
  patientById: Map<string, PatientRecord>
}> {
  const db = getHospitalDb(hospitalCode)
  const clinicId = clinic.id
  const [totalsRows, admittedVisits, services] = await Promise.all([
    db.visit_totals.where('clinic_id').equals(clinicId).toArray(),
    db.visits
      .where('clinic_id')
      .equals(clinicId)
      .filter((v) => v.admitted_at !== null && v.discharged_at === null)
      .toArray(),
    db.services.where('clinic_id').equals(clinicId).toArray(),
  ])

  const svcNames = new Map(services.map((s) => [s.id, s.name]))
  const totalsById = new Map(totalsRows.map((t) => [t.visit_id, t]))
  const admittedIds = admittedVisits.map((v) => v.id)
  const admittedStays =
    admittedIds.length > 0
      ? await db.bed_stays.where('visit_id').anyOf(admittedIds).toArray()
      : []

  const staysByVisit = new Map<string, typeof admittedStays>()
  for (const s of admittedStays) {
    let arr = staysByVisit.get(s.visit_id)
    if (!arr) {
      arr = []
      staysByVisit.set(s.visit_id, arr)
    }
    arr.push(s)
  }

  const nowIso = new Date().toISOString()
  const roomSoFarByVisit = new Map<string, number>()
  for (const v of admittedVisits) {
    if (!v.admitted_at) continue
    const charges = computeRoomCharges({
      admittedAt: v.admitted_at,
      leavingAt: nowIso,
      rule: (v.room_charge_rule ?? clinic.room_charge_rule) as RoomChargeRule,
      timeZone: clinic.time_zone,
      bedStays: (staysByVisit.get(v.id) ?? []).map((s) => ({
        ...s,
        room_name: svcNames.get(s.room_service_id) ?? 'Room',
      })),
    })
    roomSoFarByVisit.set(v.id, charges.totalAmount)
  }

  const candidateVisitIds = new Set<string>(admittedIds)
  for (const t of totalsRows) {
    if (t.balance > 0) candidateVisitIds.add(t.visit_id)
  }
  const candidateIdsArr = Array.from(candidateVisitIds)
  const candidateVisits =
    candidateIdsArr.length > 0 ? await db.visits.bulkGet(candidateIdsArr) : []

  const validVisits = candidateVisits.filter(
    (v): v is VisitRecord =>
      Boolean(v) &&
      v!.clinic_id === clinicId &&
      shouldCountVisitInReports(v!, totalsById.get(v!.id)?.paid ?? 0),
  )
  const patientIds = Array.from(
    new Set(
      validVisits
        .map((v) => v.patient_id)
        .filter((x): x is string => Boolean(x)),
    ),
  )
  const patients =
    patientIds.length > 0 ? await db.patients.bulkGet(patientIds) : []
  const patientById = new Map<string, PatientRecord>()
  for (const pt of patients) {
    if (pt) patientById.set(pt.id, pt)
  }

  const debtInputs = validVisits.map((v) => {
    const t = totalsById.get(v.id)
    const isAdmitted = v.admitted_at !== null && v.discharged_at === null
    return {
      visit_id: v.id,
      visit_number: v.visit_number,
      patient_id: v.patient_id,
      buyer_name: v.buyer_name,
      opened_at: v.opened_at,
      is_admitted: isAdmitted,
      total: t?.total ?? 0,
      room_so_far: isAdmitted ? (roomSoFarByVisit.get(v.id) ?? 0) : 0,
      paid: t?.paid ?? 0,
    }
  })

  return {
    summary: computeDebtsReport({
      visits: debtInputs,
      todayDateKey,
      timeZone: clinic.time_zone,
    }),
    patientById,
  }
}

export function useDebtsReportData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  todayDateKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const data = useLiveQuery(async () => {
    if (!code || !clinic) return null
    return loadDebtsSummary(code, clinic, todayDateKey)
  }, [
    code,
    clinic?.id,
    clinic?.room_charge_rule,
    clinic?.time_zone,
    todayDateKey,
  ])

  return { data: data ?? null, loading: data === undefined }
}

export interface ClosingsReportData {
  pharmacyShifts: PharmacyShiftRecord[]
  notClosedYet: NotClosedYetRow[]
  cashToReceive: CashClosingRecord[]
  closings: CashClosingRecord[]
  periodFromByClosing: Map<string, string>
  handoversByClosing: Map<string, CashHandoverRecord[]>
  effectiveHandoverByClosing: Map<string, CashHandoverRecord>
  diffCount: number
  staffById: Map<string, StaffRecord>
  deviceById: Map<string, DeviceRecord>
}

export function useClosingsReportData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  fromDateKey: string,
  toDateKey: string,
  diffOnly: boolean,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
  const clinicMethods = clinic?.payment_methods ?? [
    'cash',
    'mtn_momo',
    'orange_money',
  ]

  const data = useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const db = getHospitalDb(code)
    const { startIso, endIso } = dateKeyRangeUtcIso(
      fromDateKey,
      toDateKey,
      timeZone,
    )

    const [openPayments, allClosings, staffList, devicesList, pharmacyShifts] =
      await Promise.all([
        db.payments
          .where('clinic_id')
          .equals(clinicId)
          .filter((p) => p.closing_id === null)
          .toArray(),
        db.cash_closings
          .where('[clinic_id+closed_at]')
          .between([clinicId, startIso], [clinicId, endIso], true, true)
          .toArray(),
        db.staff.where('clinic_id').equals(clinicId).toArray(),
        db.devices.where('clinic_id').equals(clinicId).toArray(),
        db.pharmacy_shifts
          .where('[clinic_id+closed_at]')
          .between([clinicId, startIso], [clinicId, endIso], true, true)
          .toArray(),
      ])
    const closingsInRange = allClosings.filter(
      (c) => c.closed_at >= startIso && c.closed_at <= endIso,
    )

    const closingIdsInRange = allClosings.map((closing) => closing.id)
    const allHandovers = closingIdsInRange.length
      ? await db.cash_handovers
          .where('closing_id')
          .anyOf(closingIdsInRange)
          .toArray()
      : []
    const handoversByClosing = new Map<string, CashHandoverRecord[]>()
    for (const h of allHandovers) {
      const list = handoversByClosing.get(h.closing_id) ?? []
      list.push(h)
      handoversByClosing.set(h.closing_id, list)
    }
    const effectiveHandoverByClosing = new Map<string, CashHandoverRecord>()
    for (const [cid, list] of handoversByClosing.entries()) {
      const eff = resolveEffectiveHandover(list)
      if (eff) effectiveHandoverByClosing.set(cid, eff)
    }

    const cashToReceive = clinic
      ? allClosings
          .filter((c) =>
            isClosingWaitingHandover(
              c,
              clinic,
              handoversByClosing.get(c.id) ?? [],
            ),
          )
          .sort((a, b) => a.closed_at.localeCompare(b.closed_at))
      : []

    // Include closed parents for any unclosed corrections so ownership resolves accurately
    const parentIds = Array.from(
      new Set(
        openPayments
          .map((p) => p.corrects_payment_id)
          .filter((x): x is string => Boolean(x)),
      ),
    )
    const extraParents =
      parentIds.length > 0 ? await db.payments.bulkGet(parentIds) : []
    const combinedPayments = new Map<string, PaymentRecord>()
    for (const p of openPayments) combinedPayments.set(p.id, p)
    for (const p of extraParents) {
      if (p && p.clinic_id === clinicId) combinedPayments.set(p.id, p)
    }

    const notClosedYet = computeNotClosedYetRows(
      Array.from(combinedPayments.values()),
      clinicMethods,
    )

    const filteredClosings = closingsInRange
      .filter((c) => c.clinic_id === clinicId)
      .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
    const closingIds = filteredClosings.map((c) => c.id)
    const closedPayments =
      closingIds.length > 0
        ? await db.payments.where('closing_id').anyOf(closingIds).toArray()
        : []
    const periodFromByClosing = new Map<string, string>()
    for (const p of closedPayments) {
      if (!p.closing_id) continue
      const cur = periodFromByClosing.get(p.closing_id)
      if (!cur || p.created_at < cur) {
        periodFromByClosing.set(p.closing_id, p.created_at)
      }
    }
    const diffCount = filteredClosings.filter((c) => c.difference !== 0).length
    const closings = diffOnly
      ? filteredClosings.filter((c) => c.difference !== 0)
      : filteredClosings

    return {
      notClosedYet,
      cashToReceive,
      closings,
      periodFromByClosing,
      handoversByClosing,
      effectiveHandoverByClosing,
      diffCount,
      staffById: new Map(staffList.map((s) => [s.id, s])),
      deviceById: new Map(devicesList.map((d) => [d.id, d])),
      pharmacyShifts,
    } satisfies ClosingsReportData
  }, [
    code,
    clinicId,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
    fromDateKey,
    toDateKey,
    diffOnly,
    timeZone,
  ])

  return { data: data ?? null, loading: data === undefined }
}

async function loadStockSummary(
  hospitalCode: string,
  clinic: ClinicRecord,
  todayIso: string,
  monthKey: string,
): Promise<{
  summary: StockReportSummary
  productNameById: Map<string, string>
  staffNameById: Map<string, string>
  countLines: import('@/db/types').StockCountLineRecord[]
  checks: import('@/db/types').StockCheckRecord[]
  removedOperations: {
    id: string
    documentId: string | null
    productId: string
    quantity: number
    reason: string
    value: number | null
    atSellingPrice: boolean
    createdAt: string
    createdBy: string
  }[]
}> {
  const db = getHospitalDb(hospitalCode)
  const clinicId = clinic.id
  const { startIso, endIso } = monthRangeUtcIso(monthKey, clinic.time_zone)

  const [products, batches, levels, movementsInMonth, staffList] =
    await Promise.all([
      db.products.where('clinic_id').equals(clinicId).toArray(),
      db.batches.where('clinic_id').equals(clinicId).toArray(),
      db.stock_levels.where('clinic_id').equals(clinicId).toArray(),
      db.stock_movements
        .where('created_at')
        .between(startIso, endIso, true, true)
        .toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])

  const docIds = Array.from(
    new Set(
      movementsInMonth
        .filter((m) => m.clinic_id === clinicId && m.document_id)
        .map((m) => m.document_id!),
    ),
  )
  const docs = docIds.length > 0 ? await db.stock_documents.bulkGet(docIds) : []
  const docDateById = new Map<string, string>()
  for (const d of docs) {
    if (d) docDateById.set(d.id, d.doc_date)
  }

  const countMovements = movementsInMonth
    .filter((m) => m.clinic_id === clinicId && m.kind === 'count')
    .map((m) => ({
      id: m.id,
      product_id: m.product_id,
      batch_id: m.batch_id,
      document_id: m.document_id,
      quantity: m.quantity,
      created_by: m.created_by,
      created_at: m.created_at,
      doc_date:
        (m.document_id ? docDateById.get(m.document_id) : null) ??
        m.created_at.slice(0, 10),
    }))

  const removedMovements = movementsInMonth
    .filter((m) => m.clinic_id === clinicId && m.kind === 'removed')
    .map((m) => ({
      id: m.id,
      product_id: m.product_id,
      batch_id: m.batch_id,
      quantity: m.quantity,
      reason: m.reason ?? null,
    }))

  const productUnits = await db.product_units
    .where('clinic_id')
    .equals(clinicId)
    .toArray()
  const sellingPriceByProduct: Record<string, number> = {}
  for (const u of productUnits) {
    if (!u.active || u.selling_price === null) continue
    const perPiece = u.selling_price / Math.max(1, u.size)
    if (u.size === 1 || sellingPriceByProduct[u.product_id] === undefined) {
      sellingPriceByProduct[u.product_id] = perPiece
    }
  }

  const summary = computeStockReportSummary({
    products,
    batches,
    levels,
    countMovements,
    removedMovements,
    sellingPriceByProduct,
    todayIsoDate: todayIso,
    expiryWarningDays: clinic.expiry_warning_days,
  })

  const [countLines, checks] = await Promise.all([
    docIds.length
      ? db.stock_count_lines.where('document_id').anyOf(docIds).toArray()
      : [],
    docIds.length
      ? db.stock_checks
          .where('target_id')
          .anyOf(docIds)
          .filter((check) => check.clinic_id === clinicId)
          .toArray()
      : [],
  ])
  const batchById = new Map(batches.map((batch) => [batch.id, batch]))
  const removedOperations = movementsInMonth
    .filter((m) => m.clinic_id === clinicId && m.kind === 'removed')
    .map((m) => ({
      id: m.id,
      documentId: m.document_id,
      productId: m.product_id,
      quantity: Math.abs(m.quantity),
      reason: m.reason ?? 'other',
      createdAt: m.created_at,
      createdBy: m.created_by,
      ...stockReportMovementValue(
        m.quantity,
        batchById.get(m.batch_id),
        sellingPriceByProduct[m.product_id] ?? null,
      ),
    }))
  return {
    summary,
    countLines,
    checks,
    removedOperations,
    productNameById: new Map(
      products.map((p) => [
        p.id,
        [p.name, p.strength].filter(Boolean).join(' '),
      ]),
    ),
    staffNameById: new Map(staffList.map((s) => [s.id, s.full_name])),
  }
}

export function useStockReportData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  todayIso: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const monthKey = monthKeyFromDateKey(todayIso)
  const data = useLiveQuery(async () => {
    if (!code || !clinic) return null
    return loadStockSummary(code, clinic, todayIso, monthKey)
  }, [
    code,
    clinic?.id,
    clinic?.expiry_warning_days,
    clinic?.time_zone,
    todayIso,
    monthKey,
  ])

  return { data: data ?? null, loading: data === undefined }
}

export function useIssuesReportData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const data = useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const db = getHospitalDb(code)
    const [issues, staffList, products, visits, devices] = await Promise.all([
      db.issues.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
      db.products.where('clinic_id').equals(clinicId).toArray(),
      db.visits.where('clinic_id').equals(clinicId).toArray(),
      db.devices.where('clinic_id').equals(clinicId).toArray(),
    ])
    const patientIds = Array.from(
      new Set(
        visits.map((v) => v.patient_id).filter((x): x is string => Boolean(x)),
      ),
    )
    const patients =
      patientIds.length > 0 ? await db.patients.bulkGet(patientIds) : []
    const patientById = new Map<string, PatientRecord>()
    for (const p of patients) {
      if (p) patientById.set(p.id, p)
    }

    const sorted = [...issues].sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    )
    const stockIssueProductIds = Array.from(
      new Set(
        sorted
          .filter((i) => i.kind === 'stock_below_zero')
          .map((i) =>
            typeof i.details?.product_id === 'string'
              ? i.details.product_id
              : i.record_id,
          )
          .filter(Boolean),
      ),
    )
    const stockBelowZeroDetailById = new Map<
      string,
      { given: number; had: number; now: number }
    >()
    if (stockIssueProductIds.length > 0) {
      const mvs = await db.stock_movements
        .where('product_id')
        .anyOf(stockIssueProductIds)
        .toArray()
      for (const iss of sorted) {
        if (iss.kind !== 'stock_below_zero') continue
        const pid =
          typeof iss.details?.product_id === 'string'
            ? iss.details.product_id
            : iss.record_id
        const bid =
          typeof iss.details?.batch_id === 'string'
            ? iss.details.batch_id
            : null
        const loc =
          typeof iss.details?.location === 'string'
            ? iss.details.location
            : null
        const nowQty =
          typeof iss.details?.quantity === 'number'
            ? iss.details.quantity
            : typeof iss.details?.balance === 'number'
              ? iss.details.balance
              : null
        if (
          typeof iss.details?.given === 'number' &&
          typeof iss.details?.had === 'number' &&
          nowQty !== null
        ) {
          stockBelowZeroDetailById.set(iss.id, {
            given: iss.details.given,
            had: iss.details.had,
            now: nowQty,
          })
          continue
        }
        if (nowQty === null) continue
        const issMs = Date.parse(iss.created_at)
        const matchingMv = mvs
          .filter(
            (m) =>
              m.product_id === pid &&
              m.quantity < 0 &&
              (!bid || m.batch_id === bid) &&
              (!loc || m.location === loc) &&
              Date.parse(m.created_at) <= issMs + 5000,
          )
          .sort(
            (a, b) =>
              Math.abs(Date.parse(a.created_at) - issMs) -
              Math.abs(Date.parse(b.created_at) - issMs),
          )[0]
        if (matchingMv) {
          const given = Math.abs(matchingMv.quantity)
          const had = nowQty + given
          stockBelowZeroDetailById.set(iss.id, { given, had, now: nowQty })
        }
      }
    }

    const openIssues: IssueRecord[] = []
    const checkedIssues: IssueRecord[] = []
    for (const iss of sorted) {
      if (iss.resolved_at === null) openIssues.push(iss)
      else checkedIssues.push(iss)
    }

    return {
      openIssues,
      checkedIssues,
      staffNameById: new Map(staffList.map((s) => [s.id, s.full_name])),
      productNameById: new Map(
        products.map((p) => [
          p.id,
          [p.name, p.strength].filter(Boolean).join(' '),
        ]),
      ),
      visitById: new Map(visits.map((v) => [v.id, v])),
      patientById,
      deviceLabelById: new Map(devices.map((d) => [d.id, d.label])),
      stockBelowZeroDetailById,
    }
  }, [code, clinicId])

  return { data: data ?? null, loading: data === undefined }
}

export function useOpenIssuesCount(
  hospitalCode: string,
  clinicId: string,
): number {
  const code = normalizeHospitalCode(hospitalCode)
  return (
    useLiveQuery(async () => {
      if (!code || !clinicId) return 0
      const db = getHospitalDb(code)
      return db.issues
        .where('clinic_id')
        .equals(clinicId)
        .filter((i) => i.resolved_at === null)
        .count()
    }, [code, clinicId]) ?? 0
  )
}

export function useReportsOverviewData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  todayDateKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const data = useLiveQuery(async () => {
    if (!code || !clinic) return null
    const db = getHospitalDb(code)
    const clinicId = clinic.id
    const tz = clinic.time_zone
    const yesterdayKey = shiftDateKey(todayDateKey, -1)
    const thisMonthKey = monthKeyFromDateKey(todayDateKey)
    const prevMonthKey = shiftMonthKey(thisMonthKey, -1)
    const prevMonthStart = `${prevMonthKey}-01`
    const thisMonthEnd =
      daysInMonthKey(thisMonthKey).slice(-1)[0] ?? todayDateKey
    const thisMonthRange = monthRangeUtcIso(thisMonthKey, tz)

    const [
      moneyInputs,
      debtsData,
      stockData,
      openIssuesCount,
      allClosings,
      allHandovers,
      allBillItems,
      allProducts,
      allUnits,
    ] = await Promise.all([
      loadMoneyInputsForRange(code, clinicId, prevMonthStart, thisMonthEnd, tz),
      loadDebtsSummary(code, clinic, todayDateKey),
      loadStockSummary(code, clinic, todayDateKey, thisMonthKey),
      db.issues
        .where('clinic_id')
        .equals(clinicId)
        .filter((i) => i.resolved_at === null)
        .count(),
      db.cash_closings.where('clinic_id').equals(clinicId).toArray(),
      db.cash_handovers.where('clinic_id').equals(clinicId).toArray(),
      db.bill_items
        .where('[clinic_id+missing_price+created_at]')
        .between([clinicId, 1, Dexie.minKey], [clinicId, 1, Dexie.maxKey])
        .toArray(),
      db.products
        .where('clinic_id')
        .equals(clinicId)
        .filter((p) => p.active)
        .toArray(),
      db.product_units
        .where('clinic_id')
        .equals(clinicId)
        .filter((u) => u.active)
        .toArray(),
    ])
    const unpricedGivenItemsCount = allBillItems.length
    const pricedProductIds = new Set<string>()
    for (const u of allUnits) {
      if (u.selling_price !== null) pricedProductIds.add(u.product_id)
    }
    const unpricedProductsCount = allProducts.filter(
      (p) => !pricedProductIds.has(p.id),
    ).length
    const closingsThisMonth = allClosings.filter(
      (c) =>
        c.closed_at >= thisMonthRange.startIso &&
        c.closed_at <= thisMonthRange.endIso,
    )
    const handoverByClosing = new Map<string, CashHandoverRecord[]>()
    for (const h of allHandovers) {
      const list = handoverByClosing.get(h.closing_id) ?? []
      list.push(h)
      handoverByClosing.set(h.closing_id, list)
    }
    const waitingHandovers = allClosings.filter((c) =>
      isClosingWaitingHandover(c, clinic, handoverByClosing.get(c.id) ?? []),
    )
    const cashToReceiveCount = waitingHandovers.length
    const cashToReceiveAmount = waitingHandovers.reduce(
      (sum, c) => sum + c.counted_cash,
      0,
    )

    const todayReport = computeDayMoneyReport({
      dayKey: todayDateKey,
      billItems: moneyInputs.billItems,
      payments: moneyInputs.payments,
      serviceCategoryById: moneyInputs.serviceCategoryById,
      visitDischargedAtById: moneyInputs.visitDischargedAtById,
      paymentsByIdLookup: moneyInputs.paymentLookup,
      billItemsByIdLookup: moneyInputs.itemLookup,
      timeZone: tz,
    })
    const yesterdayReport = computeDayMoneyReport({
      dayKey: yesterdayKey,
      billItems: moneyInputs.billItems,
      payments: moneyInputs.payments,
      serviceCategoryById: moneyInputs.serviceCategoryById,
      visitDischargedAtById: moneyInputs.visitDischargedAtById,
      paymentsByIdLookup: moneyInputs.paymentLookup,
      billItemsByIdLookup: moneyInputs.itemLookup,
      timeZone: tz,
    })
    const thisMonthReport = computeMonthMoneyReport({
      monthKey: thisMonthKey,
      billItems: moneyInputs.billItems,
      payments: moneyInputs.payments,
      serviceCategoryById: moneyInputs.serviceCategoryById,
      visitDischargedAtById: moneyInputs.visitDischargedAtById,
      paymentsByIdLookup: moneyInputs.paymentLookup,
      billItemsByIdLookup: moneyInputs.itemLookup,
      timeZone: tz,
    })
    const prevMonthReport = computeMonthMoneyReport({
      monthKey: prevMonthKey,
      billItems: moneyInputs.billItems,
      payments: moneyInputs.payments,
      serviceCategoryById: moneyInputs.serviceCategoryById,
      visitDischargedAtById: moneyInputs.visitDischargedAtById,
      paymentsByIdLookup: moneyInputs.paymentLookup,
      billItemsByIdLookup: moneyInputs.itemLookup,
      timeZone: tz,
    })

    const last7Days: Array<{ dateKey: string; received: number }> = []
    for (let offset = -6; offset <= 0; offset += 1) {
      const dk = shiftDateKey(todayDateKey, offset)
      const rep =
        offset === 0
          ? todayReport
          : offset === -1
            ? yesterdayReport
            : computeDayMoneyReport({
                dayKey: dk,
                billItems: moneyInputs.billItems,
                payments: moneyInputs.payments,
                serviceCategoryById: moneyInputs.serviceCategoryById,
                visitDischargedAtById: moneyInputs.visitDischargedAtById,
                paymentsByIdLookup: moneyInputs.paymentLookup,
                billItemsByIdLookup: moneyInputs.itemLookup,
                timeZone: tz,
              })
      last7Days.push({ dateKey: dk, received: rep.received })
    }

    const closingsWithDiffCount = closingsThisMonth.filter(
      (c) => c.clinic_id === clinicId && c.difference !== 0,
    ).length

    return {
      receivedToday: todayReport.received,
      refundedToday: todayReport.refunds,
      netReceivedToday: todayReport.receivedLessRefunds,
      todayByMethod: todayReport.receivedByMethod,
      receivedYesterday: yesterdayReport.received,
      receivedThisMonth: thisMonthReport.received,
      receivedPrevMonth: prevMonthReport.received,
      last7Days,
      thisMonthKey,
      prevMonthKey,
      debts: debtsData.summary,
      patientById: debtsData.patientById,
      stock: stockData.summary,
      openIssuesCount,
      closingsWithDiffCount,
      cashToReceiveCount,
      cashToReceiveAmount,
      waitingCashClosings: waitingHandovers,
      activeStaff: moneyInputs.staffList,
      unpricedGivenItemsCount,
      unpricedProductsCount,
    }
  }, [
    code,
    clinic?.id,
    clinic?.room_charge_rule,
    clinic?.expiry_warning_days,
    clinic?.time_zone,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
    todayDateKey,
  ])

  return { data: data ?? null, loading: data === undefined }
}

export function useReportsStaffAndSyncMeta(
  hospitalCode: string,
  clinicId: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  return (
    useLiveQuery(async () => {
      if (!code || !clinicId) return null
      const db = getHospitalDb(code)
      const [staff, devices, syncEntry] = await Promise.all([
        db.staff.where('clinic_id').equals(clinicId).toArray(),
        db.devices.where('clinic_id').equals(clinicId).toArray(),
        db.device_settings.get('sync'),
      ])
      const syncMeta = syncEntry?.value as SyncStateMeta | undefined
      return {
        staff,
        devices,
        lastSyncAt: syncMeta?.last_sync_at ?? null,
      }
    }, [code, clinicId]) ?? null
  )
}

export interface ActivitySubjectHit {
  key: string
  kind: 'patient' | 'visit' | 'receipt'
  label: string
  subLabel?: string
  recordIds: string[]
}

export async function searchActivitySubjects(
  hospitalCode: string,
  clinicId: string,
  rawQuery: string,
): Promise<ActivitySubjectHit[]> {
  const q = rawQuery.trim()
  if (q.length < 2) return []
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const lower = q.toLowerCase()
  const upper = q.toUpperCase()

  const [patients, visits, payments] = await Promise.all([
    db.patients
      .where('clinic_id')
      .equals(clinicId)
      .filter(
        (p) =>
          p.full_name.toLowerCase().includes(lower) ||
          p.patient_number.toUpperCase().includes(upper) ||
          (p.phone ?? '').includes(q),
      )
      .limit(8)
      .toArray(),
    db.visits
      .where('visit_number')
      .startsWithIgnoreCase(q)
      .filter((v) => v.clinic_id === clinicId)
      .limit(6)
      .toArray(),
    db.payments
      .where('receipt_number')
      .startsWithIgnoreCase(q)
      .filter((p) => p.clinic_id === clinicId)
      .limit(6)
      .toArray(),
  ])

  const hits: ActivitySubjectHit[] = []

  // For each patient, include all their visit IDs so ops on their visits appear too
  for (const pt of patients) {
    const ptVisits = await db.visits.where('patient_id').equals(pt.id).toArray()
    hits.push({
      key: `patient:${pt.id}`,
      kind: 'patient',
      label: pt.full_name,
      subLabel: pt.patient_number,
      recordIds: [pt.id, ...ptVisits.map((v) => v.id)],
    })
  }

  for (const v of visits) {
    hits.push({
      key: `visit:${v.id}`,
      kind: 'visit',
      label: v.visit_number,
      recordIds: [v.id],
    })
  }

  // For each receipt, include linked corrections/refunds referencing it
  for (const p of payments) {
    const rootId = p.corrects_payment_id ?? p.id
    const related = await db.payments
      .where('visit_id')
      .equals(p.visit_id)
      .filter((x) => x.id === rootId || x.corrects_payment_id === rootId)
      .toArray()
    const ids = Array.from(new Set([p.id, rootId, ...related.map((r) => r.id)]))
    hits.push({
      key: `receipt:${p.id}`,
      kind: 'receipt',
      label: p.receipt_number,
      recordIds: ids,
    })
  }

  return hits.slice(0, 12)
}

export function formatMonthHeadingLabel(
  monthKey: string,
  locale: string,
): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return monthKey
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15))
  const intl = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  return new Intl.DateTimeFormat(intl, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt)
}

export function formatDayHeadingLabel(dateKey: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!m) return dateKey
  const dt = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12),
  )
  const intl = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  return new Intl.DateTimeFormat(intl, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt)
}

export function formatShortDayLabel(dateKey: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!m) return dateKey
  const dt = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12),
  )
  const intl = locale.startsWith('fr') ? 'fr-FR' : 'en-GB'
  return new Intl.DateTimeFormat(intl, {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt)
}

export function isSameDayInHospitalTz(
  iso: string,
  dateKey: string,
  timeZone?: string | null,
): boolean {
  const parts = datePartsInTimeZone(new Date(iso), timeZone)
  const k = `${parts.year}-${String(parts.month + 1).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
  return k === dateKey
}

export interface MissingPriceItemRow {
  id: string
  visitId: string
  visitNumber: string
  patientName: string
  itemName: string
  quantity: number
  unitName: string
  dateIso: string
}

export function useMissingPricesData(hospitalCode: string, clinicId: string) {
  const code = normalizeHospitalCode(hospitalCode)
  const data = useLiveQuery(async () => {
    if (!code || !clinicId) return []
    const db = getHospitalDb(code)
    const items = await db.bill_items
      .where('[clinic_id+missing_price+created_at]')
      .between([clinicId, 1, Dexie.minKey], [clinicId, 1, Dexie.maxKey])
      .toArray()
    if (items.length === 0) return []
    const visitIds = Array.from(new Set(items.map((it) => it.visit_id)))
    const visitsRaw = await db.visits.bulkGet(visitIds)
    const visitById = new Map<string, VisitRecord>()
    const ptIds = new Set<string>()
    for (const v of visitsRaw) {
      if (!v) continue
      visitById.set(v.id, v)
      if (v.patient_id) ptIds.add(v.patient_id)
    }
    const ptsRaw = ptIds.size > 0 ? await db.patients.bulkGet([...ptIds]) : []
    const ptById = new Map<string, PatientRecord>()
    for (const p of ptsRaw) if (p) ptById.set(p.id, p)

    const rows: MissingPriceItemRow[] = items.map((it) => {
      const v = visitById.get(it.visit_id)
      const p = v?.patient_id ? ptById.get(v.patient_id) : undefined
      return {
        id: it.id,
        visitId: it.visit_id,
        visitNumber: v?.visit_number ?? '—',
        patientName: v?.is_walk_in
          ? v.buyer_name || 'Walk-in'
          : (p?.full_name ?? v?.visit_number ?? '—'),
        itemName: it.name,
        quantity: it.quantity,
        unitName: it.unit_name,
        dateIso: it.given_at ?? it.created_at,
      }
    })
    rows.sort((a, b) => b.dateIso.localeCompare(a.dateIso))
    return rows
  }, [code, clinicId])

  return { rows: data ?? [], loading: data === undefined }
}

export interface DayReportSummaryRow {
  id: string
  dayKey: string
  receivedByMethod: Record<string, number>
  receivedTotal: number
  unclosedPeopleCount: number
  incompleteDevices: Array<{ label: string; lastSeen: string | null }>
}

export function useWaitingCashCount(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
): number {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const count = useLiveQuery(async () => {
    if (!code || !clinicId || !clinic) return 0
    if (clinic.cash_handover_enabled === false) return 0
    const db = getHospitalDb(code)
    const [closings, handovers] = await Promise.all([
      db.cash_closings.where('clinic_id').equals(clinicId).toArray(),
      db.cash_handovers.where('clinic_id').equals(clinicId).toArray(),
    ])
    const handoversByClosing = new Map<string, CashHandoverRecord[]>()
    for (const h of handovers) {
      const list = handoversByClosing.get(h.closing_id) ?? []
      list.push(h)
      handoversByClosing.set(h.closing_id, list)
    }
    let waiting = 0
    for (const c of closings) {
      if (
        isClosingWaitingHandover(c, clinic, handoversByClosing.get(c.id) ?? [])
      ) {
        waiting += 1
      }
    }
    return waiting
  }, [
    code,
    clinicId,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
  ])
  return count ?? 0
}

export function useToReceiveData(
  hospitalCode: string,
  clinic: ClinicRecord | undefined,
  todayDateKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
  const clinicMethods = clinic?.payment_methods ?? [
    'cash',
    'mtn_momo',
    'orange_money',
  ]

  const data = useLiveQuery(async () => {
    if (!code || !clinicId || !clinic) return null
    const db = getHospitalDb(code)
    const rangeFrom = shiftDateKey(todayDateKey, -14)
    const rangeTo = shiftDateKey(todayDateKey, -1)

    const [
      closings,
      handovers,
      staffList,
      devicesList,
      pharmacyShifts,
      inputs,
    ] = await Promise.all([
      db.cash_closings.where('clinic_id').equals(clinicId).toArray(),
      db.cash_handovers.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
      db.devices.where('clinic_id').equals(clinicId).toArray(),
      db.pharmacy_shifts.where('clinic_id').equals(clinicId).toArray(),
      loadMoneyInputsForRange(code, clinicId, rangeFrom, rangeTo, timeZone),
    ])

    const handoversByClosing = new Map<string, CashHandoverRecord[]>()
    for (const h of handovers) {
      const list = handoversByClosing.get(h.closing_id) ?? []
      list.push(h)
      handoversByClosing.set(h.closing_id, list)
    }

    const waitingClosings = closings
      .filter((c) =>
        isClosingWaitingHandover(c, clinic, handoversByClosing.get(c.id) ?? []),
      )
      .sort((a, b) => a.closed_at.localeCompare(b.closed_at))

    const waitingIds = waitingClosings.map((c) => c.id)
    const waitingPayments =
      waitingIds.length > 0
        ? await db.payments.where('closing_id').anyOf(waitingIds).toArray()
        : []
    const periodFromByClosing = new Map<string, string>()
    const paymentsByClosing = new Map<string, PaymentRecord[]>()
    for (const p of waitingPayments) {
      if (!p.closing_id) continue
      const cur = periodFromByClosing.get(p.closing_id)
      if (!cur || p.created_at < cur) {
        periodFromByClosing.set(p.closing_id, p.created_at)
      }
      const list = paymentsByClosing.get(p.closing_id) ?? []
      list.push(p)
      paymentsByClosing.set(p.closing_id, list)
    }

    const deviceById = new Map(devicesList.map((d) => [d.id, d]))
    const dayReports: DayReportSummaryRow[] = []
    for (let offset = -1; offset >= -14; offset -= 1) {
      const dayKey = shiftDateKey(todayDateKey, offset)
      const { endIso } = dateKeyRangeUtcIso(dayKey, dayKey, timeZone)
      const report = computeDayMoneyReport({
        dayKey,
        billItems: inputs.billItems,
        payments: inputs.payments,
        serviceCategoryById: inputs.serviceCategoryById,
        visitDischargedAtById: inputs.visitDischargedAtById,
        paymentsByIdLookup: inputs.paymentLookup,
        billItemsByIdLookup: inputs.itemLookup,
        timeZone,
      })
      const dayPayments = inputs.payments.filter((p) => {
        if (p.clinic_id !== clinicId) return false
        const parts = datePartsInTimeZone(new Date(p.taken_at), timeZone)
        return (
          `${parts.year}-${String(parts.month + 1).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}` ===
          dayKey
        )
      })
      const unclosedPeople = new Set<string>()
      const activeDeviceIds = new Set<string>()
      for (const p of dayPayments) {
        activeDeviceIds.add(p.device_id)
        if (p.closing_id === null) {
          unclosedPeople.add(p.created_by)
        }
      }
      const incompleteDevices: Array<{
        label: string
        lastSeen: string | null
      }> = []
      for (const devId of activeDeviceIds) {
        const dev = deviceById.get(devId)
        if (!dev) continue
        if (!dev.last_seen || dev.last_seen < endIso) {
          incompleteDevices.push({
            label: dev.label,
            lastSeen: dev.last_seen ?? null,
          })
        }
      }
      const receivedByMethod: Record<string, number> = {}
      for (const m of clinicMethods) {
        receivedByMethod[m] = report.receivedByMethod[m] ?? 0
      }
      dayReports.push({
        id: dayKey,
        dayKey,
        receivedByMethod,
        receivedTotal: report.received,
        unclosedPeopleCount: unclosedPeople.size,
        incompleteDevices,
      })
    }

    return {
      waitingClosings,
      periodFromByClosing,
      paymentsByClosing,
      dayReports,
      pharmacyShifts: [...pharmacyShifts]
        .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
        .slice(0, 30),
      staffById: new Map(staffList.map((s) => [s.id, s])),
      deviceById,
    }
  }, [
    code,
    clinicId,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
    todayDateKey,
    timeZone,
    clinicMethods.join(','),
  ])

  return { data: data ?? null, loading: data === undefined }
}

export interface PharmacyShiftReportProductRow {
  id: string
  productName: string
  unitName: string
  givenOut: number
  takenBack: number
}

export interface PharmacyShiftWaitingRow {
  id: string
  visitId: string
  visitNumber: string
  patientName: string
  drugsToGive: number
}

export interface PharmacyShiftReportDetail {
  shiftId: string
  pharmacistName: string
  computerLabel: string
  periodFrom: string | null
  closedAt: string
  note: string | null
  products: PharmacyShiftReportProductRow[]
  totalGiven: number
  totalReturned: number
  waiting: PharmacyShiftWaitingRow[]
  waitingCount: number
}

/**
 * Pharmacist shift report worked out from synced dispenses and waiting bills.
 * Used by Accountant / Director when opening a pharmacy shift notification or row.
 */
export function usePharmacyShiftReportDetail(
  hospitalCode: string,
  clinicId: string,
  shiftId: string | null,
): { data: PharmacyShiftReportDetail | null; loading: boolean } {
  const code = normalizeHospitalCode(hospitalCode)
  const data =
    useLiveQuery(async (): Promise<PharmacyShiftReportDetail | null> => {
      if (!code || !clinicId || !shiftId) return null
      const db = getHospitalDb(code)
      const shift = await db.pharmacy_shifts.get(shiftId)
      if (!shift || shift.clinic_id !== clinicId) return null

      const fromIso = shift.period_from ?? '1970-01-01T00:00:00.000Z'
      const [dispenses, waitingTotals, staffRow, deviceRow] = await Promise.all(
        [
          db.dispenses
            .where('[clinic_id+created_at]')
            .between(
              [clinicId, fromIso],
              [clinicId, shift.closed_at],
              true,
              true,
            )
            .filter(
              (d) =>
                d.created_by === shift.pharmacist_id &&
                (!d.device_id || d.device_id === shift.device_id),
            )
            .toArray(),
          db.visit_totals
            .where('clinic_id')
            .equals(clinicId)
            .filter((vt) => (vt.drugs_to_give ?? 0) > 0)
            .limit(50)
            .toArray(),
          db.staff.get(shift.pharmacist_id),
          db.devices.get(shift.device_id),
        ],
      )

      const itemIds = Array.from(new Set(dispenses.map((d) => d.bill_item_id)))
      const billItems =
        itemIds.length > 0 ? await db.bill_items.bulkGet(itemIds) : []
      const itemById = new Map<string, (typeof billItems)[number]>()
      for (const bi of billItems) {
        if (bi) itemById.set(bi.id, bi)
      }

      const agg = new Map<
        string,
        {
          productName: string
          unitName: string
          givenOut: number
          takenBack: number
        }
      >()
      let totalGiven = 0
      let totalReturned = 0
      for (const d of dispenses) {
        const bi = itemById.get(d.bill_item_id)
        const name = bi?.name ?? '—'
        const unitName = bi?.unit_name ?? ''
        const key = `${name}::${unitName}`
        const cur = agg.get(key) ?? {
          productName: name,
          unitName,
          givenOut: 0,
          takenBack: 0,
        }
        if (d.kind === 'return') {
          cur.takenBack += Math.abs(d.quantity)
          totalReturned += Math.abs(d.quantity)
        } else {
          cur.givenOut += Math.abs(d.quantity)
          totalGiven += Math.abs(d.quantity)
        }
        agg.set(key, cur)
      }

      const waitingVisitIds = waitingTotals.map((vt) => vt.visit_id)
      const waitingVisits =
        waitingVisitIds.length > 0
          ? await db.visits.bulkGet(waitingVisitIds)
          : []
      const waitingPatientIds = Array.from(
        new Set(
          waitingVisits
            .map((v) => v?.patient_id)
            .filter((id): id is string => Boolean(id)),
        ),
      )
      const waitingPatients =
        waitingPatientIds.length > 0
          ? await db.patients.bulkGet(waitingPatientIds)
          : []
      const patientById = new Map<string, PatientRecord>()
      for (const pt of waitingPatients) {
        if (pt) patientById.set(pt.id, pt)
      }
      const waiting: PharmacyShiftWaitingRow[] = []
      for (let i = 0; i < waitingTotals.length; i += 1) {
        const vt = waitingTotals[i]!
        const v = waitingVisits[i]
        if (!v) continue
        const pt = v.patient_id ? patientById.get(v.patient_id) : undefined
        waiting.push({
          id: v.id,
          visitId: v.id,
          visitNumber: v.visit_number,
          patientName: pt?.full_name || v.buyer_name || v.visit_number,
          drugsToGive: vt.drugs_to_give ?? 0,
        })
      }

      const products: PharmacyShiftReportProductRow[] = Array.from(
        agg.entries(),
      )
        .map(([id, row]) => ({ id, ...row }))
        .sort((a, b) => a.productName.localeCompare(b.productName))

      return {
        shiftId: shift.id,
        pharmacistName: staffRow?.full_name ?? '—',
        computerLabel: deviceRow?.label ?? '',
        periodFrom: shift.period_from,
        closedAt: shift.closed_at,
        note: shift.note,
        products,
        totalGiven,
        totalReturned,
        waiting,
        waitingCount: waiting.reduce((sum, row) => sum + row.drugsToGive, 0),
      }
    }, [code, clinicId, shiftId])

  return { data: data ?? null, loading: Boolean(shiftId) && data === undefined }
}

export interface DepartmentGiftReportRow {
  id: string
  department: string
  productId: string
  productName: string
  quantity: number
  prevQuantity: number
  muchMore: boolean
  people: string[]
}

export function useDepartmentGiftsReport(
  hospitalCode: string,
  clinicId: string,
  monthKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  return useLiveQuery(async (): Promise<DepartmentGiftReportRow[]> => {
    if (!code || !clinicId || !/^\d{4}-\d{2}$/.test(monthKey)) return []
    const db = getHospitalDb(code)
    const [year, month] = monthKey.split('-').map(Number)
    const prevDate = new Date(Date.UTC(year, month - 2, 1))
    const prevMonthKey = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`
    const [docs, movs, products] = await Promise.all([
      db.stock_documents
        .where('clinic_id')
        .equals(clinicId)
        .filter(
          (d) =>
            d.kind === 'given' &&
            (d.doc_date.startsWith(monthKey) ||
              d.doc_date.startsWith(prevMonthKey)),
        )
        .toArray(),
      db.stock_movements
        .where('clinic_id')
        .equals(clinicId)
        .filter((m) => m.kind === 'given')
        .toArray(),
      db.products.where('clinic_id').equals(clinicId).toArray(),
    ])
    const authors = await db.staff.bulkGet(
      Array.from(new Set(docs.map((doc) => doc.created_by))),
    )
    const authorNameById = new Map(
      authors
        .filter((staff) => staff?.clinic_id === clinicId)
        .map((staff) => [staff!.id, staff!.full_name]),
    )
    const docById = new Map(docs.map((d) => [d.id, d]))
    const prodById = new Map(
      products.map((p) => [
        p.id,
        [p.name, p.strength].filter(Boolean).join(' '),
      ]),
    )
    const curAgg = new Map<
      string,
      {
        department: string
        productId: string
        qty: number
        people: Set<string>
      }
    >()
    const prevAgg = new Map<string, number>()

    for (const m of movs) {
      if (!m.document_id) continue
      const d = docById.get(m.document_id)
      if (!d || !d.department) continue
      const key = `${d.department}:${m.product_id}`
      const qty = Math.abs(m.quantity)
      if (d.doc_date.startsWith(monthKey)) {
        const entry = curAgg.get(key) ?? {
          department: d.department,
          productId: m.product_id,
          qty: 0,
          people: new Set<string>(),
        }
        entry.qty += qty
        entry.people.add(authorNameById.get(d.created_by) ?? '\u2014')
        curAgg.set(key, entry)
      } else if (d.doc_date.startsWith(prevMonthKey)) {
        prevAgg.set(key, (prevAgg.get(key) ?? 0) + qty)
      }
    }

    return Array.from(curAgg.entries())
      .map(([id, e]) => {
        const prevQty = prevAgg.get(id) ?? 0
        return {
          id,
          department: e.department,
          productId: e.productId,
          productName: prodById.get(e.productId) ?? e.productId,
          quantity: e.qty,
          prevQuantity: prevQty,
          muchMore: prevQty > 0 && e.qty > prevQty * 1.5,
          people: Array.from(e.people).sort((a, b) => a.localeCompare(b)),
        }
      })
      .sort((a, b) => {
        const byDept = a.department.localeCompare(b.department)
        if (byDept !== 0) return byDept
        return a.productName.localeCompare(b.productName)
      })
  }, [code, clinicId, monthKey])
}

export interface StockCheckCandidateRow {
  products: string
  countLines: {
    id: string
    product: string
    location: string
    expected: number
    counted: number
  }[]
  id: string
  targetKind:
    'delivery' | 'fix_delivery' | 'transfer' | 'count' | 'remove' | 'return'
  targetId: string
  when: string
  authorId: string
  authorName: string
  summary: string
  quantity: number
  value: number
  sentQuantity?: number
  arrivedQuantity?: number
  diffQuantity?: number
  reasonKey?: string | null
  reason: string
  latestCheck: {
    verdict: 'ok' | 'problem'
    remark: string | null
    checkedByName: string
    checkedAt: string
  } | null
}

const STOCK_CHECKS_SINCE_ISO = '2026-12-26T00:00:00.000Z'

export function useStockChecksData(hospitalCode: string, clinicId: string) {
  const code = normalizeHospitalCode(hospitalCode)
  const data = useLiveQuery(async () => {
    if (!code || !clinicId) return { toCheck: [], checked: [] }
    const db = getHospitalDb(code)
    const checks = await db.stock_checks
      .where('clinic_id')
      .equals(clinicId)
      .toArray()
    const checkedDocIds = new Set(checks.map((c) => c.target_id))
    const thirtyDaysAgoIso = new Date(
      Date.now() - 30 * 86_400_000,
    ).toISOString()
    const cutoffIso =
      STOCK_CHECKS_SINCE_ISO < thirtyDaysAgoIso
        ? STOCK_CHECKS_SINCE_ISO
        : thirtyDaysAgoIso
    const [docs, movs, countLines, batches, products, staff] =
      await Promise.all([
        db.stock_documents
          .where('clinic_id')
          .equals(clinicId)
          .filter(
            (d) =>
              d.created_at >= cutoffIso ||
              (d.kind === 'transfer' &&
                Boolean(d.transfer_confirmed_at) &&
                d.transfer_confirmed_at! >= STOCK_CHECKS_SINCE_ISO) ||
              checkedDocIds.has(d.id),
          )
          .toArray(),
        db.stock_movements.where('clinic_id').equals(clinicId).toArray(),
        db.stock_count_lines.where('clinic_id').equals(clinicId).toArray(),
        db.batches.where('clinic_id').equals(clinicId).toArray(),
        db.products.where('clinic_id').equals(clinicId).toArray(),
        db.staff.where('clinic_id').equals(clinicId).toArray(),
      ])
    const countLinesByDoc = new Map<string, typeof countLines>()
    for (const cl of countLines) {
      const list = countLinesByDoc.get(cl.document_id) ?? []
      list.push(cl)
      countLinesByDoc.set(cl.document_id, list)
    }
    const staffById = new Map(staff.map((s) => [s.id, s.full_name]))
    const prodById = new Map(
      products.map((p) => [
        p.id,
        [p.name, p.strength].filter(Boolean).join(' '),
      ]),
    )
    const batchCostById = new Map<string, number>()
    for (const b of batches) {
      if (b.unit_cost !== null && b.cost_unit_size && b.cost_unit_size > 0) {
        batchCostById.set(b.id, b.unit_cost / b.cost_unit_size)
      }
    }
    const movsByDoc = new Map<string, typeof movs>()
    for (const m of movs) {
      if (!m.document_id) continue
      const list = movsByDoc.get(m.document_id) ?? []
      list.push(m)
      movsByDoc.set(m.document_id, list)
    }
    const latestCheckByKey = new Map<string, (typeof checks)[number]>()
    for (const c of checks) {
      const key = `${c.target_kind}:${c.target_id}`
      const prev = latestCheckByKey.get(key)
      if (!prev || c.checked_at > prev.checked_at) {
        latestCheckByKey.set(key, c)
      }
    }
    const nowMs = Date.now()
    const toCheck: StockCheckCandidateRow[] = []
    const checked: StockCheckCandidateRow[] = []

    for (const d of docs) {
      let targetKind: StockCheckCandidateRow['targetKind'] | null = null
      if (d.kind === 'delivery') targetKind = 'delivery'
      else if (d.kind === 'fix_delivery') targetKind = 'fix_delivery'
      else if (
        d.kind === 'removed' &&
        (d.reason === 'lost' || d.reason === 'damaged' || d.reason === 'other')
      ) {
        targetKind = 'remove'
      } else if (d.kind === 'count') {
        const dMovs = movsByDoc.get(d.id) ?? []
        if (dMovs.some((m) => m.quantity !== 0)) targetKind = 'count'
      } else if (d.kind === 'transfer' && d.location === 'pharmacy') {
        const hasDiff = (d.transfer_confirm_diff ?? 0) !== 0
        const unconfirmed24h =
          !d.transfer_confirmed_at &&
          nowMs - Date.parse(d.created_at) >= 24 * 60 * 60 * 1000
        if (hasDiff || unconfirmed24h) targetKind = 'transfer'
      }
      if (!targetKind) continue

      const dMovs = movsByDoc.get(d.id) ?? []
      let qty = dMovs.reduce((s, m) => s + Math.abs(m.quantity), 0)
      let val = Math.round(
        dMovs.reduce(
          (s, m) =>
            s + Math.abs(m.quantity) * (batchCostById.get(m.batch_id) ?? 0),
          0,
        ),
      )
      let sentQuantity: number | undefined
      let arrivedQuantity: number | undefined
      let diffQuantity: number | undefined
      let reasonKey: string | null = d.reason ?? null
      let reasonText = d.reason ?? d.note ?? ''

      if (targetKind === 'transfer') {
        const sentMovs = dMovs.filter(
          (m) =>
            m.location === 'pharmacy' &&
            m.kind === 'transfer' &&
            m.created_by === d.created_by,
        )
        const pharmSent = sentMovs.reduce((s, m) => s + m.quantity, 0)
        const diff = d.transfer_confirm_diff ?? 0
        sentQuantity = pharmSent
        arrivedQuantity = pharmSent + diff
        diffQuantity = diff
        qty = Math.abs(diff)
        val = Math.round(
          sentMovs.reduce((s, m) => {
            const unitCost = batchCostById.get(m.batch_id) ?? 0
            return (
              s + unitCost * (Math.abs(diff) * (m.quantity / (pharmSent || 1)))
            )
          }, 0),
        )
        if (!reasonText && d.transfer_confirmed_note) {
          reasonText = d.transfer_confirmed_note
        }
      } else if (targetKind === 'count') {
        const netDiff = dMovs.reduce((s, m) => s + m.quantity, 0)
        qty = netDiff
        diffQuantity = netDiff
        val = Math.round(
          dMovs.reduce(
            (s, m) =>
              s + Math.abs(m.quantity) * (batchCostById.get(m.batch_id) ?? 0),
            0,
          ),
        )
        const lines = countLinesByDoc.get(d.id) ?? []
        const firstReason = lines.find((l) => Boolean(l.reason))?.reason ?? null
        if (firstReason) {
          reasonKey = firstReason
          reasonText = firstReason
        }
      }

      const prodNames = Array.from(
        new Set(dMovs.map((m) => prodById.get(m.product_id) ?? '')),
      )
        .filter(Boolean)
        .slice(0, 3)
        .join(', ')

      const key = `${targetKind}:${d.id}`
      const chk = latestCheckByKey.get(key)
      const row: StockCheckCandidateRow = {
        products: prodNames,
        countLines: (countLinesByDoc.get(d.id) ?? []).map((line) => ({
          id: line.id,
          product: prodById.get(line.product_id) ?? '\u2014',
          location: line.location,
          expected: line.expected_quantity,
          counted: line.counted_quantity,
        })),
        id: key,
        targetKind,
        targetId: d.id,
        when:
          targetKind === 'transfer' && d.transfer_confirmed_at
            ? d.transfer_confirmed_at
            : d.created_at,
        authorId: d.created_by,
        authorName: staffById.get(d.created_by) ?? '—',
        summary:
          d.supplier || d.supplier_invoice
            ? [d.supplier, d.supplier_invoice].filter(Boolean).join(' · ')
            : prodNames || '—',
        quantity: qty,
        value: val,
        sentQuantity,
        arrivedQuantity,
        diffQuantity,
        reasonKey,
        reason: reasonText,
        latestCheck: chk
          ? {
              verdict: chk.verdict,
              remark: chk.remark,
              checkedByName: staffById.get(chk.checked_by) ?? '—',
              checkedAt: chk.checked_at,
            }
          : null,
      }
      if (chk) checked.push(row)
      else toCheck.push(row)
    }

    toCheck.sort((a, b) => b.when.localeCompare(a.when))
    checked.sort((a, b) =>
      (b.latestCheck?.checkedAt ?? '').localeCompare(
        a.latestCheck?.checkedAt ?? '',
      ),
    )
    return { toCheck, checked }
  }, [code, clinicId])

  return {
    data: data ?? { toCheck: [], checked: [] },
    loading: data === undefined,
  }
}

/** The open report stays reactive; no hospital rows are copied into React state. */
export function useCashRecordData(
  hospitalCode: string,
  closingId: string | null,
) {
  return useLiveQuery(async () => {
    if (!closingId) return null
    const db = getHospitalDb(hospitalCode)
    const closing = await db.cash_closings.get(closingId)
    if (!closing) return null
    const [payments, handovers, cashier, device] = await Promise.all([
      db.payments.where('closing_id').equals(closingId).toArray(),
      db.cash_handovers.where('closing_id').equals(closingId).toArray(),
      db.staff.get(closing.cashier_id),
      db.devices.get(closing.device_id),
    ])
    const effective = resolveEffectiveHandover(handovers) ?? null
    const receiverIds = [...new Set(handovers.map((h) => h.received_by))]
    const receivers = await db.staff.bulkGet(receiverIds)
    const receiverNames = new Map(
      receivers.flatMap((staff) =>
        staff ? [[staff.id, staff.full_name] as const] : [],
      ),
    )
    payments.sort((a, b) => b.created_at.localeCompare(a.created_at))
    return {
      closing,
      periodFrom: payments.at(-1)?.created_at ?? closing.closed_at,
      payments,
      handovers,
      effective,
      cashierName: cashier?.full_name ?? '\u2014',
      computerLabel: device?.label ?? '',
      receiverNames,
      receiverName: effective
        ? (receiverNames.get(effective.received_by) ?? '\u2014')
        : '\u2014',
    }
  }, [hospitalCode, closingId])
}

export function useMissingPriceSuggestion(
  hospitalCode: string,
  itemId: string,
) {
  return useLiveQuery(async () => {
    const db = getHospitalDb(hospitalCode)
    const item = await db.bill_items.get(itemId)
    if (!item?.product_id) return null
    const units = (
      await db.product_units
        .where('product_id')
        .equals(item.product_id)
        .toArray()
    ).filter((unit) => unit.active)
    const unit =
      units.find((unit) => unit.size === item.unit_size) ??
      units.find((unit) => unit.size === 1)
    return unit ? resolveUnitSellingPrice(units, unit.id).price : null
  }, [hospitalCode, itemId])
}
