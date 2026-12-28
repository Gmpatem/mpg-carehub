import { datePartsInTimeZone } from '@/lib/format'
import {
  computeCashClosingPreview,
  resolvePaymentClosingOwner,
  type ClosingCandidatePayment,
} from '@/rules/cashier'
import {
  computeProductStockWarnings,
  computeStockValue,
  type StockRemovalReason,
  type StockWarningCode,
} from '@/rules/stock'

export function dateKeyFromIso(
  iso: string | null | undefined,
  timeZone?: string | null,
): string | null {
  if (!iso) return null
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return null
  const { year, month, day } = datePartsInTimeZone(dt, timeZone)
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function monthKeyFromDateKey(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!m) return dateKey
  const dt = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays),
  )
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return monthKey
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + deltaMonths, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

export function daysInMonthKey(monthKey: string): string[] {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!m) return []
  const year = Number(m[1])
  const monthIdx = Number(m[2]) - 1
  const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate()
  const out: string[] = []
  for (let d = 1; d <= lastDay; d++) {
    out.push(
      `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    )
  }
  return out
}

export function daysBetweenDateKeys(
  olderKey: string,
  newerKey: string,
): number {
  const a = Date.parse(`${olderKey}T00:00:00Z`)
  const b = Date.parse(`${newerKey}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.max(0, Math.round((b - a) / 86_400_000))
}

export interface ReportBillItemInput {
  id: string
  visit_id: string
  kind: 'service' | 'product' | 'room'
  service_id: string | null
  product_id: string | null
  amount: number | null
  given_at: string | null
  takes_back_item_id?: string | null
  cancelled_at: string | null
  created_at: string
}

export interface ReportPaymentInput {
  id: string
  visit_id: string
  receipt_number: string
  kind: 'payment' | 'deposit' | 'refund' | 'correction'
  method: string
  amount: number
  corrects_payment_id: string | null
  reason: string | null
  taken_at: string
  created_by: string
  created_at: string
}

export function billItemReportDayKey(
  item: ReportBillItemInput,
  itemsById: ReadonlyMap<string, ReportBillItemInput>,
  visitDischargedAtById: ReadonlyMap<string, string | null>,
  timeZone?: string | null,
): string | null {
  if (item.cancelled_at !== null) return null
  if (item.takes_back_item_id) {
    const original = itemsById.get(item.takes_back_item_id)
    if (original) {
      return billItemReportDayKey(
        { ...original, cancelled_at: null },
        itemsById,
        visitDischargedAtById,
        timeZone,
      )
    }
  }
  if (item.kind === 'room') {
    const dischargedAt = visitDischargedAtById.get(item.visit_id)
    if (dischargedAt) return dateKeyFromIso(dischargedAt, timeZone)
  }
  return dateKeyFromIso(item.given_at ?? item.created_at, timeZone)
}

export function paymentReportDayKey(
  payment: Pick<ReportPaymentInput, 'taken_at'>,
  timeZone?: string | null,
): string | null {
  return dateKeyFromIso(payment.taken_at, timeZone)
}

export function resolvePaymentAttributionStaffId(
  payment: Pick<
    ReportPaymentInput,
    'id' | 'kind' | 'corrects_payment_id' | 'created_by'
  >,
  paymentsById: ReadonlyMap<
    string,
    Pick<
      ReportPaymentInput,
      'id' | 'kind' | 'corrects_payment_id' | 'created_by'
    >
  >,
): string {
  if (payment.kind !== 'correction' || !payment.corrects_payment_id) {
    return payment.created_by
  }
  let cur:
    | Pick<
        ReportPaymentInput,
        'id' | 'kind' | 'corrects_payment_id' | 'created_by'
      >
    | undefined = payment
  const seen = new Set<string>()
  while (cur && cur.corrects_payment_id && !seen.has(cur.id)) {
    seen.add(cur.id)
    const parent = paymentsById.get(cur.corrects_payment_id)
    if (!parent) return cur.created_by
    cur = parent
  }
  return cur?.created_by ?? payment.created_by
}

export type BilledTypeBucket =
  'lab' | 'drugs' | 'consultation' | 'room' | 'procedure' | 'other'

export function classifyBillItemBucket(
  item: Pick<ReportBillItemInput, 'kind' | 'service_id'>,
  serviceCategoryById: ReadonlyMap<string, string>,
): BilledTypeBucket {
  if (item.kind === 'product') return 'drugs'
  if (item.kind === 'room') return 'room'
  const cat = (
    item.service_id ? (serviceCategoryById.get(item.service_id) ?? '') : ''
  )
    .trim()
    .toLowerCase()
  if (cat === 'lab' || cat === 'laboratory') return 'lab'
  if (cat === 'consultation') return 'consultation'
  if (cat === 'room') return 'room'
  if (cat === 'procedure') return 'procedure'
  if (cat === 'drugs' || cat === 'drug' || cat === 'pharmacy') return 'drugs'
  return 'other'
}

export interface CashierMoneyRow {
  staffId: string
  byMethod: Record<string, number>
  total: number
}

export interface BilledTypeRow {
  bucket: BilledTypeBucket
  amount: number
}

export interface RefundReportRow {
  id: string
  dayKey: string
  visit_id: string
  receipt_number: string
  taken_at: string
  method: string
  amount: number
  created_by: string
  reason: string | null
}

export interface DayMoneyReport {
  dayKey: string
  billed: number
  received: number
  refunds: number
  receivedLessRefunds: number
  receivedByMethod: Record<string, number>
  byCashier: CashierMoneyRow[]
  billedByType: BilledTypeRow[]
  refundRows: RefundReportRow[]
}

export interface MonthMoneyReport {
  monthKey: string
  billed: number
  received: number
  refunds: number
  receivedLessRefunds: number
  receivedByMethod: Record<string, number>
  byCashier: CashierMoneyRow[]
  billedByType: BilledTypeRow[]
  days: DayMoneyReport[]
  refundRows: RefundReportRow[]
}

export function computeDayMoneyReport(input: {
  dayKey: string
  billItems: readonly ReportBillItemInput[]
  payments: readonly ReportPaymentInput[]
  serviceCategoryById: ReadonlyMap<string, string>
  visitDischargedAtById: ReadonlyMap<string, string | null>
  paymentsByIdLookup?: ReadonlyMap<
    string,
    Pick<
      ReportPaymentInput,
      'id' | 'kind' | 'corrects_payment_id' | 'created_by'
    >
  >
  billItemsByIdLookup?: ReadonlyMap<string, ReportBillItemInput>
  timeZone?: string | null
}): DayMoneyReport {
  const itemsById =
    input.billItemsByIdLookup ??
    new Map(input.billItems.map((it) => [it.id, it]))
  const paymentsById =
    input.paymentsByIdLookup ?? new Map(input.payments.map((p) => [p.id, p]))

  let billed = 0
  const bucketTotals = new Map<BilledTypeBucket, number>()
  for (const item of input.billItems) {
    if (item.cancelled_at !== null || item.amount === null) continue
    const itemDay = billItemReportDayKey(
      item,
      itemsById,
      input.visitDischargedAtById,
      input.timeZone,
    )
    if (itemDay !== input.dayKey) continue
    billed += item.amount
    const bucket = classifyBillItemBucket(item, input.serviceCategoryById)
    bucketTotals.set(bucket, (bucketTotals.get(bucket) ?? 0) + item.amount)
  }

  let received = 0
  let refunds = 0
  const receivedByMethod: Record<string, number> = {}
  const cashierMap = new Map<string, CashierMoneyRow>()
  const refundRows: RefundReportRow[] = []

  for (const p of input.payments) {
    const pDay = paymentReportDayKey(p, input.timeZone)
    if (pDay !== input.dayKey) continue
    if (p.kind === 'refund') {
      const absAmt = Math.abs(p.amount)
      refunds += absAmt
      refundRows.push({
        id: p.id,
        dayKey: input.dayKey,
        visit_id: p.visit_id,
        receipt_number: p.receipt_number,
        taken_at: p.taken_at,
        method: p.method,
        amount: absAmt,
        created_by: p.created_by,
        reason: p.reason,
      })
      continue
    }

    received += p.amount
    receivedByMethod[p.method] = (receivedByMethod[p.method] ?? 0) + p.amount
    const attrStaffId = resolvePaymentAttributionStaffId(p, paymentsById)
    let row = cashierMap.get(attrStaffId)
    if (!row) {
      row = { staffId: attrStaffId, byMethod: {}, total: 0 }
      cashierMap.set(attrStaffId, row)
    }
    row.byMethod[p.method] = (row.byMethod[p.method] ?? 0) + p.amount
    row.total += p.amount
  }

  refundRows.sort((a, b) => b.taken_at.localeCompare(a.taken_at))

  const byCashier = Array.from(cashierMap.values()).sort(
    (a, b) => b.total - a.total || a.staffId.localeCompare(b.staffId),
  )

  const bucketOrder: BilledTypeBucket[] = [
    'lab',
    'drugs',
    'consultation',
    'room',
    'procedure',
    'other',
  ]
  const billedByType: BilledTypeRow[] = bucketOrder
    .filter((b) => (bucketTotals.get(b) ?? 0) !== 0)
    .map((bucket) => ({ bucket, amount: bucketTotals.get(bucket) ?? 0 }))
    .sort((a, b) => b.amount - a.amount)

  return {
    dayKey: input.dayKey,
    billed,
    received,
    refunds,
    receivedLessRefunds: received - refunds,
    receivedByMethod,
    byCashier,
    billedByType,
    refundRows,
  }
}

export function computeMonthMoneyReport(input: {
  monthKey: string
  billItems: readonly ReportBillItemInput[]
  payments: readonly ReportPaymentInput[]
  serviceCategoryById: ReadonlyMap<string, string>
  visitDischargedAtById: ReadonlyMap<string, string | null>
  paymentsByIdLookup?: ReadonlyMap<
    string,
    Pick<
      ReportPaymentInput,
      'id' | 'kind' | 'corrects_payment_id' | 'created_by'
    >
  >
  billItemsByIdLookup?: ReadonlyMap<string, ReportBillItemInput>
  timeZone?: string | null
}): MonthMoneyReport {
  const itemsById =
    input.billItemsByIdLookup ??
    new Map(input.billItems.map((it) => [it.id, it]))
  const paymentsById =
    input.paymentsByIdLookup ?? new Map(input.payments.map((p) => [p.id, p]))

  const dayKeys = daysInMonthKey(input.monthKey)
  const days: DayMoneyReport[] = dayKeys.map((dayKey) =>
    computeDayMoneyReport({
      dayKey,
      billItems: input.billItems,
      payments: input.payments,
      serviceCategoryById: input.serviceCategoryById,
      visitDischargedAtById: input.visitDischargedAtById,
      paymentsByIdLookup: paymentsById,
      billItemsByIdLookup: itemsById,
      timeZone: input.timeZone,
    }),
  )

  let billed = 0
  let received = 0
  let refunds = 0
  const receivedByMethod: Record<string, number> = {}
  const cashierMap = new Map<string, CashierMoneyRow>()
  const bucketTotals = new Map<BilledTypeBucket, number>()
  const refundRows: RefundReportRow[] = []

  for (const d of days) {
    billed += d.billed
    received += d.received
    refunds += d.refunds
    for (const [m, v] of Object.entries(d.receivedByMethod)) {
      receivedByMethod[m] = (receivedByMethod[m] ?? 0) + v
    }
    for (const c of d.byCashier) {
      let row = cashierMap.get(c.staffId)
      if (!row) {
        row = { staffId: c.staffId, byMethod: {}, total: 0 }
        cashierMap.set(c.staffId, row)
      }
      for (const [m, v] of Object.entries(c.byMethod)) {
        row.byMethod[m] = (row.byMethod[m] ?? 0) + v
      }
      row.total += c.total
    }
    for (const bt of d.billedByType) {
      bucketTotals.set(
        bt.bucket,
        (bucketTotals.get(bt.bucket) ?? 0) + bt.amount,
      )
    }
    for (const rf of d.refundRows) {
      refundRows.push(rf)
    }
  }

  refundRows.sort((a, b) => b.taken_at.localeCompare(a.taken_at))

  return {
    monthKey: input.monthKey,
    billed,
    received,
    refunds,
    receivedLessRefunds: received - refunds,
    receivedByMethod,
    byCashier: Array.from(cashierMap.values()).sort(
      (a, b) => b.total - a.total || a.staffId.localeCompare(b.staffId),
    ),
    billedByType: Array.from(bucketTotals.entries())
      .filter(([, v]) => v !== 0)
      .map(([bucket, amount]) => ({ bucket, amount }))
      .sort((a, b) => b.amount - a.amount),
    days: [...days].reverse(),
    refundRows,
  }
}

export interface DebtVisitInput {
  visit_id: string
  visit_number: string
  patient_id: string | null
  buyer_name: string | null
  opened_at: string
  is_admitted: boolean
  total: number
  room_so_far: number
  paid: number
}

export interface DebtVisitDetail {
  visit_id: string
  visit_number: string
  opened_at: string
  openedDayKey: string
  is_admitted: boolean
  totalWithRoom: number
  paid: number
  owed: number
}

export interface DebtorRow {
  key: string
  patient_id: string | null
  oldestVisitId: string
  oldestDayKey: string
  ageDays: number
  isAdmitted: boolean
  totalOwed: number
  visits: DebtVisitDetail[]
}

export interface DebtsReportSummary {
  totalOwed: number
  patientCount: number
  olderThan30DaysAmount: number
  olderThan30DaysCount: number
  admittedCount: number
  admittedOwed: number
  debtors: DebtorRow[]
}

export function computeDebtsReport(input: {
  visits: readonly DebtVisitInput[]
  todayDateKey: string
  timeZone?: string | null
}): DebtsReportSummary {
  const byDebtor = new Map<string, DebtorRow>()

  let admittedAllCount = 0
  for (const v of input.visits) {
    if (v.is_admitted) admittedAllCount += 1
    const totalWithRoom = v.total + (v.is_admitted ? v.room_so_far : 0)
    const owed = totalWithRoom - v.paid
    // Credits on one visit never reduce another visit's debt
    if (owed <= 0) continue

    const key = v.patient_id ?? `walkin:${v.visit_id}`
    const openedDayKey =
      dateKeyFromIso(v.opened_at, input.timeZone) ?? input.todayDateKey
    const detail: DebtVisitDetail = {
      visit_id: v.visit_id,
      visit_number: v.visit_number,
      opened_at: v.opened_at,
      openedDayKey,
      is_admitted: v.is_admitted,
      totalWithRoom,
      paid: v.paid,
      owed,
    }

    let debtor = byDebtor.get(key)
    if (!debtor) {
      debtor = {
        key,
        patient_id: v.patient_id,
        oldestVisitId: v.visit_id,
        oldestDayKey: openedDayKey,
        ageDays: daysBetweenDateKeys(openedDayKey, input.todayDateKey),
        isAdmitted: v.is_admitted,
        totalOwed: owed,
        visits: [detail],
      }
      byDebtor.set(key, debtor)
    } else {
      debtor.totalOwed += owed
      debtor.visits.push(detail)
      if (v.is_admitted) debtor.isAdmitted = true
      if (openedDayKey < debtor.oldestDayKey) {
        debtor.oldestDayKey = openedDayKey
        debtor.oldestVisitId = v.visit_id
        debtor.ageDays = daysBetweenDateKeys(openedDayKey, input.todayDateKey)
      }
    }
  }

  let totalOwed = 0
  let olderThan30DaysAmount = 0
  let olderThan30DaysCount = 0
  let admittedCount = 0
  let admittedOwed = 0

  const debtors = Array.from(byDebtor.values())
  for (const d of debtors) {
    d.visits.sort((a, b) => a.opened_at.localeCompare(b.opened_at))
    totalOwed += d.totalOwed
    if (d.ageDays > 30) {
      olderThan30DaysAmount += d.totalOwed
      olderThan30DaysCount += 1
    }
    if (d.isAdmitted) {
      admittedCount += 1
      admittedOwed += d.totalOwed
    }
  }

  debtors.sort(
    (a, b) => b.totalOwed - a.totalOwed || a.key.localeCompare(b.key),
  )

  return {
    totalOwed,
    patientCount: debtors.length,
    olderThan30DaysAmount,
    olderThan30DaysCount,
    admittedCount: admittedAllCount,
    admittedOwed,
    debtors,
  }
}

export interface NotClosedYetRow {
  id: string
  staffId: string
  deviceId: string
  earliestTakenAt: string
  expectedCash: number
  expectedByMethod: Record<string, number>
  correctionsByMethod: Record<string, number>
  openCount: number
}

export function computeNotClosedYetRows(
  allPayments: readonly (ClosingCandidatePayment & { taken_at: string })[],
  clinicMethods: readonly string[],
): NotClosedYetRow[] {
  const byId = new Map<string, ClosingCandidatePayment>()
  for (const p of allPayments) {
    byId.set(p.id, p)
  }

  const pairEarliest = new Map<
    string,
    { staffId: string; deviceId: string; earliestTakenAt: string }
  >()
  for (const p of allPayments) {
    if (p.closing_id !== null) continue
    const { ownerStaff, ownerDevice } = resolvePaymentClosingOwner(p, byId)
    const key = `${ownerStaff}:${ownerDevice}`
    const existing = pairEarliest.get(key)
    const enteredAt = p.created_at ?? p.taken_at
    if (!existing) {
      pairEarliest.set(key, {
        staffId: ownerStaff,
        deviceId: ownerDevice,
        earliestTakenAt: enteredAt,
      })
    } else if (enteredAt < existing.earliestTakenAt) {
      existing.earliestTakenAt = enteredAt
    }
  }

  const rows: NotClosedYetRow[] = []
  for (const [id, info] of pairEarliest.entries()) {
    const preview = computeCashClosingPreview(
      allPayments,
      info.staffId,
      info.deviceId,
      clinicMethods,
    )
    if (preview.paymentIdsToClose.length === 0) continue
    rows.push({
      id,
      staffId: info.staffId,
      deviceId: info.deviceId,
      earliestTakenAt: info.earliestTakenAt,
      expectedCash: preview.expectedCash,
      expectedByMethod: preview.expectedByMethod,
      correctionsByMethod: preview.correctionsByMethod,
      openCount: preview.paymentIdsToClose.length,
    })
  }

  rows.sort((a, b) => b.expectedCash - a.expectedCash)
  return rows
}

export interface StockReportProductRow {
  id: string
  name: string
  strength: string | null
  smallest_unit_name: string
  low_stock_level: number
  storeQty: number
  pharmacyQty: number
  totalQty: number
  worstWarning: StockWarningCode
  allWarnings: StockWarningCode[]
  nearestExpiry: string | null
}

export interface StockReportCountDiffRow {
  id: string
  product_id: string
  document_id: string | null
  doc_date: string
  difference: number
  value: number
  atSellingPrice: boolean
  created_by: string
  created_at: string
}

export function stockReportCountQuantities(
  lines: readonly {
    document_id: string
    product_id: string
    expected_quantity: number
    counted_quantity: number
  }[],
  documentId: string | null,
  productId: string,
) {
  const matching = lines.filter(
    (line) => line.document_id === documentId && line.product_id === productId,
  )
  return matching.length
    ? {
        expected: matching.reduce(
          (sum, line) => sum + line.expected_quantity,
          0,
        ),
        counted: matching.reduce((sum, line) => sum + line.counted_quantity, 0),
      }
    : null
}

/** The same cost-first estimate used by the stock report, with a selling-price fallback. */
export function stockReportMovementValue(
  quantity: number,
  batch:
    { unit_cost: number | null; cost_unit_size?: number | null } | undefined,
  sellingPrice: number | null,
) {
  const cost =
    batch &&
    batch.unit_cost !== null &&
    batch.cost_unit_size &&
    batch.cost_unit_size > 0
      ? batch.unit_cost / batch.cost_unit_size
      : null
  const unitValue = cost ?? sellingPrice
  return {
    value:
      unitValue === null ? null : Math.round(Math.abs(quantity) * unitValue),
    atSellingPrice: cost === null && sellingPrice !== null,
  }
}

export interface StockReportRemovedReasonRow {
  reason: StockRemovalReason
  productCount: number
  value: number
  atSellingPrice?: boolean
}

export interface StockReportSummary {
  stockValue: number
  productCount: number
  unknownCostCount: number
  expiredProductCount: number
  outOfStockCount: number
  lowCount: number
  expiringCount: number
  lookAtProducts: StockReportProductRow[]
  countDifferences: StockReportCountDiffRow[]
  removedByReason: StockReportRemovedReasonRow[]
  removedTotalProducts: number
  removedTotalValue: number
  sentBackToSupplier: StockReportRemovedReasonRow
}

export function computeStockReportSummary(input: {
  products: readonly {
    id: string
    name: string
    strength: string | null
    smallest_unit_name: string
    low_stock_level: number
    active: boolean
  }[]
  batches: readonly {
    id: string
    product_id: string
    expiry_date: string | null
    is_not_known?: boolean
    unit_cost: number | null
    cost_unit_size?: number | null
  }[]
  levels: readonly {
    product_id: string
    batch_id: string
    location: 'store' | 'pharmacy'
    quantity: number
  }[]
  countMovements: readonly {
    id: string
    product_id: string
    batch_id?: string
    document_id: string | null
    quantity: number
    created_by: string
    created_at: string
    doc_date: string
  }[]
  removedMovements: readonly {
    id: string
    product_id: string
    batch_id: string
    quantity: number
    reason: StockRemovalReason | null
  }[]
  sellingPriceByProduct?: Readonly<Record<string, number>>
  todayIsoDate: string
  expiryWarningDays?: number
}): StockReportSummary {
  const batchById = new Map(input.batches.map((b) => [b.id, b]))
  const storeByProd = new Map<string, number>()
  const pharmByProd = new Map<string, number>()
  const batchQtyByProd = new Map<
    string,
    Array<{
      expiry_date: string | null
      is_not_known: boolean
      quantity: number
    }>
  >()

  const valueRows: Array<{
    quantity: number
    unit_cost: number | null
    cost_unit_size: number | null
  }> = []

  for (const lv of input.levels) {
    if (lv.location === 'store') {
      storeByProd.set(
        lv.product_id,
        (storeByProd.get(lv.product_id) ?? 0) + lv.quantity,
      )
    } else {
      pharmByProd.set(
        lv.product_id,
        (pharmByProd.get(lv.product_id) ?? 0) + lv.quantity,
      )
    }
    const batch = batchById.get(lv.batch_id)
    if (batch) {
      valueRows.push({
        quantity: lv.quantity,
        unit_cost: batch.unit_cost,
        cost_unit_size: batch.cost_unit_size ?? null,
      })
      let arr = batchQtyByProd.get(lv.product_id)
      if (!arr) {
        arr = []
        batchQtyByProd.set(lv.product_id, arr)
      }
      arr.push({
        expiry_date: batch.expiry_date,
        is_not_known: Boolean(batch.is_not_known),
        quantity: lv.quantity,
      })
    }
  }

  const { totalValue: stockValue, unknownCostCount } =
    computeStockValue(valueRows)

  const lookAtProducts: StockReportProductRow[] = []
  let activeProductCount = 0
  let outOfStockCount = 0
  let lowCount = 0
  let expiringCount = 0
  let expiredProductCount = 0

  for (const prod of input.products) {
    if (!prod.active) continue
    activeProductCount += 1
    const storeQty = storeByProd.get(prod.id) ?? 0
    const pharmacyQty = pharmByProd.get(prod.id) ?? 0
    const warnings = computeProductStockWarnings({
      active: prod.active,
      storeQty,
      pharmacyQty,
      lowStockLevel: prod.low_stock_level,
      batches: batchQtyByProd.get(prod.id) ?? [],
      todayIsoDate: input.todayIsoDate,
      expiryWarningDays: input.expiryWarningDays,
    })
    if (warnings.all.includes('out_of_stock')) outOfStockCount += 1
    if (warnings.all.includes('low')) lowCount += 1
    if (warnings.all.includes('expiring')) expiringCount += 1
    if (warnings.all.includes('expired')) expiredProductCount += 1
    if (warnings.worst && warnings.worst !== 'stopped') {
      lookAtProducts.push({
        id: prod.id,
        name: prod.name,
        strength: prod.strength,
        smallest_unit_name: prod.smallest_unit_name,
        low_stock_level: prod.low_stock_level,
        storeQty,
        pharmacyQty,
        totalQty: storeQty + pharmacyQty,
        worstWarning: warnings.worst,
        allWarnings: warnings.all,
        nearestExpiry: warnings.nearestExpiry,
      })
    }
  }

  const priorityRank: Record<StockWarningCode, number> = {
    out_of_stock: 0,
    low: 1,
    expiring: 2,
    expired: 3,
    stopped: 4,
  }
  lookAtProducts.sort(
    (a, b) =>
      priorityRank[a.worstWarning] - priorityRank[b.worstWarning] ||
      a.name.localeCompare(b.name),
  )

  // Group count differences by document + product
  const countMap = new Map<string, StockReportCountDiffRow>()
  for (const m of input.countMovements) {
    if (m.quantity === 0) continue
    const batch = m.batch_id ? batchById.get(m.batch_id) : undefined
    const unitCost =
      batch &&
      batch.unit_cost !== null &&
      batch.cost_unit_size &&
      batch.cost_unit_size > 0
        ? batch.unit_cost / batch.cost_unit_size
        : null
    const sellPrice = input.sellingPriceByProduct?.[m.product_id] ?? null
    const usedSell = unitCost === null && sellPrice !== null
    const pieceVal = unitCost ?? sellPrice ?? 0
    const rowVal = Math.abs(m.quantity) * pieceVal

    const key = `${m.document_id ?? m.id}:${m.product_id}`
    const prev = countMap.get(key)
    if (!prev) {
      countMap.set(key, {
        id: key,
        product_id: m.product_id,
        document_id: m.document_id,
        doc_date: m.doc_date,
        difference: m.quantity,
        value: Math.round(rowVal),
        atSellingPrice: usedSell,
        created_by: m.created_by,
        created_at: m.created_at,
      })
    } else {
      prev.difference += m.quantity
      prev.value = Math.round(prev.value + rowVal)
      if (usedSell) prev.atSellingPrice = true
    }
  }
  const countDifferences = Array.from(countMap.values())
    .filter((c) => c.difference !== 0)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  // Group removed stock by reason (sent_back_to_supplier is kept on its own line, not in losses)
  const lossReasons: StockRemovalReason[] = [
    'expired',
    'damaged',
    'lost',
    'other',
  ]
  const allReasons: StockRemovalReason[] = [
    ...lossReasons,
    'sent_back_to_supplier',
  ]
  const removedProductsByReason = new Map<StockRemovalReason, Set<string>>(
    allReasons.map((r) => [r, new Set<string>()]),
  )
  const removedValueByReason = new Map<StockRemovalReason, number>(
    allReasons.map((r) => [r, 0]),
  )
  const removedUsedSellByReason = new Set<StockRemovalReason>()
  const allRemovedProducts = new Set<string>()
  let allRemovedNumerator = 0

  for (const m of input.removedMovements) {
    const reason: StockRemovalReason = m.reason ?? 'other'
    const qty = Math.abs(m.quantity)
    removedProductsByReason.get(reason)?.add(m.product_id)
    if (reason !== 'sent_back_to_supplier') {
      allRemovedProducts.add(m.product_id)
    }
    const batch = batchById.get(m.batch_id)
    const unitCost =
      batch &&
      batch.unit_cost !== null &&
      batch.cost_unit_size &&
      batch.cost_unit_size > 0
        ? batch.unit_cost / batch.cost_unit_size
        : null
    const sellPrice = input.sellingPriceByProduct?.[m.product_id] ?? null
    const pieceVal = unitCost ?? sellPrice ?? null
    if (pieceVal !== null) {
      if (unitCost === null) removedUsedSellByReason.add(reason)
      const val = qty * pieceVal
      removedValueByReason.set(
        reason,
        (removedValueByReason.get(reason) ?? 0) + val,
      )
      if (reason !== 'sent_back_to_supplier') {
        allRemovedNumerator += val
      }
    }
  }

  const removedByReason: StockReportRemovedReasonRow[] = lossReasons.map(
    (reason) => ({
      reason,
      productCount: removedProductsByReason.get(reason)?.size ?? 0,
      value: Math.round(removedValueByReason.get(reason) ?? 0),
      atSellingPrice: removedUsedSellByReason.has(reason),
    }),
  )
  const sentBackToSupplier: StockReportRemovedReasonRow = {
    reason: 'sent_back_to_supplier',
    productCount:
      removedProductsByReason.get('sent_back_to_supplier')?.size ?? 0,
    value: Math.round(removedValueByReason.get('sent_back_to_supplier') ?? 0),
    atSellingPrice: removedUsedSellByReason.has('sent_back_to_supplier'),
  }

  return {
    stockValue,
    productCount: activeProductCount,
    unknownCostCount,
    expiredProductCount,
    outOfStockCount,
    lowCount,
    expiringCount,
    lookAtProducts,
    countDifferences,
    removedByReason,
    removedTotalProducts: allRemovedProducts.size,
    removedTotalValue: Math.round(allRemovedNumerator),
    sentBackToSupplier,
  }
}

export interface HandoverLike {
  id: string
  closing_id: string
  amount_received: number
  difference: number
  reason: string | null
  received_by: string
  received_at: string
  corrects_handover_id: string | null
  created_at: string
  seq: number
}

/**
 * Picks the active confirmation for a closing: latest correction if any, else
 * the first non-correction by server seq (then created_at).
 */
export function resolveEffectiveHandover<T extends HandoverLike>(
  handovers: readonly T[],
): T | null {
  if (handovers.length === 0) return null
  const byOrderAsc = [...handovers].sort((a, b) => {
    if (a.seq > 0 && b.seq > 0 && a.seq !== b.seq) return a.seq - b.seq
    if (a.seq > 0 && b.seq === 0) return -1
    if (a.seq === 0 && b.seq > 0) return 1
    return a.created_at.localeCompare(b.created_at)
  })
  const corrections = byOrderAsc.filter((h) => h.corrects_handover_id !== null)
  if (corrections.length > 0) {
    return corrections[corrections.length - 1]
  }
  return byOrderAsc[0] ?? null
}

export function isNoCashClosing(closing: {
  expected_by_method?: Record<string, number>
  counted_cash: number
}): boolean {
  return (
    (closing.expected_by_method?.cash ?? 0) === 0 && closing.counted_cash === 0
  )
}

export function isClosingWaitingHandover(
  closing: {
    closed_at: string
    expected_by_method?: Record<string, number>
    counted_cash: number
  },
  clinic: {
    cash_handover_enabled?: boolean
    cash_handover_from?: string | null
  },
  handovers: readonly HandoverLike[],
): boolean {
  if (clinic.cash_handover_enabled === false) return false
  if (isNoCashClosing(closing)) return false
  if (
    clinic.cash_handover_from &&
    closing.closed_at < clinic.cash_handover_from
  ) {
    return false
  }
  return handovers.length === 0
}
