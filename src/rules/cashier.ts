import { datePartsInTimeZone } from '@/lib/format'
import {
  computeVisitTotals,
  type VisitPaymentStatus,
  type VisitTotalsSummary,
} from '@/rules/patients'

export function isVisitOpenForBilling(
  visit: {
    opened_at: string
    admitted_at: string | null
    discharged_at: string | null
  },
  now: Date = new Date(),
  timeZone?: string | null,
): boolean {
  if (visit.discharged_at !== null) return false
  if (visit.admitted_at !== null) return true
  const opened = datePartsInTimeZone(new Date(visit.opened_at), timeZone)
  const today = datePartsInTimeZone(now, timeZone)
  return (
    opened.year === today.year &&
    opened.month === today.month &&
    opened.day === today.day
  )
}

export function isUnpaidWalkIn(
  visit: { is_walk_in: boolean },
  paid: number,
): boolean {
  return Boolean(visit.is_walk_in) && paid <= 0
}

/** Refunds and corrections do not turn a completed sale into a new sale. */
export function isWalkInSaleLocked(
  visit: { is_walk_in: boolean } | null | undefined,
  payments: readonly { kind: string; amount: number }[],
): boolean {
  return (
    Boolean(visit?.is_walk_in) &&
    payments.some(
      (payment) =>
        (payment.kind === 'payment' || payment.kind === 'deposit') &&
        payment.amount > 0,
    )
  )
}

/**
 * Unpaid walk-in lists leave Cashier and Pharmacy waiting lists at the end of the next hospital day.
 * They remain searchable by bill/visit number.
 */
export function isWalkInVisibleInLists(
  visit: { is_walk_in: boolean; opened_at: string },
  paid: number,
  now: Date = new Date(),
  timeZone?: string | null,
): boolean {
  if (!isUnpaidWalkIn(visit, paid)) return true
  const opened = datePartsInTimeZone(new Date(visit.opened_at), timeZone)
  const today = datePartsInTimeZone(now, timeZone)
  const openedDayUtc = Date.UTC(opened.year, opened.month, opened.day)
  const todayDayUtc = Date.UTC(today.year, today.month, today.day)
  const diffDays = Math.floor((todayDayUtc - openedDayUtc) / 86_400_000)
  return diffDays <= 1
}

/**
 * Shared report rule (Item 12): an unpaid walk-in list counts in no debt, billed amount, or report.
 */
export function shouldCountVisitInReports(
  visit: { is_walk_in: boolean },
  paid: number,
): boolean {
  return !isUnpaidWalkIn(visit, paid)
}

export function formatVisitNumber(seq: number): string {
  return `V-${String(seq).padStart(5, '0')}`
}

export function formatReceiptNumber(
  deviceNumber: number,
  receiptSeq: number,
): string {
  return `C${deviceNumber}-${String(receiptSeq).padStart(5, '0')}`
}

export interface VisitSummaryTotals extends VisitTotalsSummary {
  visit_id: string
  missing_prices: number
  drugs_to_give: number
  last_activity_at: string
}

export function computeVisitSummaryRecord(
  visit: { id: string; opened_at: string; created_at: string },
  billItems: readonly {
    id?: string
    kind?: string
    quantity?: number
    unit_size?: number
    takes_back_item_id?: string | null
    amount: number | null
    unit_price: number | null
    cancelled_at: string | null
    created_at: string
  }[],
  payments: readonly {
    amount: number
    created_at: string
  }[],
  dispenses: readonly {
    bill_item_id: string
    quantity: number
    kind: 'dispense' | 'return'
    created_at: string
  }[] = [],
): VisitSummaryTotals {
  const base = computeVisitTotals(billItems, payments)
  let missingPrices = 0
  let lastActivityAt = visit.opened_at
  if (visit.created_at > lastActivityAt) {
    lastActivityAt = visit.created_at
  }

  const takenOffByItem = new Map<string, number>()
  for (const item of billItems) {
    if (
      item.cancelled_at === null &&
      item.takes_back_item_id &&
      typeof item.quantity === 'number'
    ) {
      takenOffByItem.set(
        item.takes_back_item_id,
        (takenOffByItem.get(item.takes_back_item_id) ?? 0) +
          Math.abs(item.quantity),
      )
    }
    if (
      item.cancelled_at === null &&
      (item.unit_price === null || item.amount === null)
    ) {
      missingPrices += 1
    }
    if (item.created_at > lastActivityAt) {
      lastActivityAt = item.created_at
    }
    if (item.cancelled_at && item.cancelled_at > lastActivityAt) {
      lastActivityAt = item.cancelled_at
    }
  }

  const netDispensedByItem = new Map<string, number>()
  for (const d of dispenses) {
    const delta = d.kind === 'dispense' ? d.quantity : -d.quantity
    netDispensedByItem.set(
      d.bill_item_id,
      (netDispensedByItem.get(d.bill_item_id) ?? 0) + delta,
    )
    if (d.created_at > lastActivityAt) {
      lastActivityAt = d.created_at
    }
  }

  let drugsToGive = 0
  for (const item of billItems) {
    if (
      item.cancelled_at !== null ||
      item.kind !== 'product' ||
      item.takes_back_item_id ||
      !item.id
    ) {
      continue
    }
    const size = Math.max(1, item.unit_size ?? 1)
    const billSmallest = Math.max(0, item.quantity ?? 0) * size
    const takenOffSmallest = (takenOffByItem.get(item.id) ?? 0) * size
    const netDisp = netDispensedByItem.get(item.id) ?? 0
    if (billSmallest - takenOffSmallest - netDisp > 0) {
      drugsToGive += 1
    }
  }

  for (const p of payments) {
    if (p.created_at > lastActivityAt) {
      lastActivityAt = p.created_at
    }
  }

  return {
    visit_id: visit.id,
    ...base,
    missing_prices: missingPrices,
    drugs_to_give: drugsToGive,
    last_activity_at: lastActivityAt,
  }
}

export interface PaymentRefundEligibility {
  originalAmount: number
  alreadyRefunded: number
  alreadyCorrected: boolean
  remainingRefundable: number
  canRefund: boolean
  canCorrect: boolean
}

export function computePaymentRefundEligibility(
  payment: {
    id: string
    kind: string
    amount: number
    corrects_payment_id: string | null
    provider?: string | null
    payment_request_id?: string | null
  },
  visitPayments: readonly {
    id: string
    kind: string
    amount: number
    corrects_payment_id: string | null
  }[],
): PaymentRefundEligibility {
  const isOriginalCollection =
    (payment.kind === 'payment' || payment.kind === 'deposit') &&
    payment.amount > 0

  if (!isOriginalCollection) {
    return {
      originalAmount: 0,
      alreadyRefunded: 0,
      alreadyCorrected: false,
      remainingRefundable: 0,
      canRefund: false,
      canCorrect: false,
    }
  }

  let alreadyRefunded = 0
  let alreadyCorrected = false
  for (const other of visitPayments) {
    if (other.corrects_payment_id !== payment.id) continue
    if (other.kind === 'refund') {
      alreadyRefunded += Math.abs(other.amount)
    } else if (other.kind === 'correction') {
      alreadyCorrected = true
    }
  }

  const remainingRefundable = alreadyCorrected
    ? 0
    : Math.max(0, payment.amount - alreadyRefunded)
  const isProviderConfirmed = Boolean(
    payment.provider || payment.payment_request_id,
  )

  return {
    originalAmount: payment.amount,
    alreadyRefunded,
    alreadyCorrected,
    remainingRefundable,
    canRefund: remainingRefundable > 0,
    canCorrect:
      !isProviderConfirmed && alreadyRefunded === 0 && !alreadyCorrected,
  }
}

export function defaultRefundAmount(
  remainingRefundable: number,
  visitBalance: number,
): number {
  if (remainingRefundable <= 0) return 0
  if (visitBalance < 0) {
    return Math.min(remainingRefundable, Math.abs(visitBalance))
  }
  return remainingRefundable
}

export function maxCorrectableAmount(
  oldAmount: number,
  visitBalance: number,
): number {
  return oldAmount + Math.max(0, visitBalance)
}

export function comparePaymentsOrder(
  a: {
    id: string
    created_at: string
    kind: string
    corrects_payment_id: string | null
    receipt_number?: string
  },
  b: {
    id: string
    created_at: string
    kind: string
    corrects_payment_id: string | null
    receipt_number?: string
  },
): number {
  const timeCmp = a.created_at.localeCompare(b.created_at)
  if (timeCmp !== 0) return timeCmp
  // When sharing created_at (a correction pair), always place the take-back before its replacement
  const aIsReversal = a.kind === 'correction' && a.corrects_payment_id !== null
  const bIsReversal = b.kind === 'correction' && b.corrects_payment_id !== null
  if (aIsReversal !== bIsReversal) return aIsReversal ? -1 : 1
  if (a.corrects_payment_id === b.id) return 1
  if (b.corrects_payment_id === a.id) return -1
  const rcptCmp = (a.receipt_number ?? '').localeCompare(b.receipt_number ?? '')
  if (rcptCmp !== 0) return rcptCmp
  return a.id.localeCompare(b.id)
}

export function computeChangeDue(
  amountToApply: number,
  amountGiven: number,
): number {
  if (!Number.isFinite(amountToApply) || !Number.isFinite(amountGiven)) {
    return 0
  }
  return amountGiven - amountToApply
}

export interface PaymentPlan {
  /** What will be saved. */
  amount: number
  problem: 'no_amount' | 'above_balance' | null
  /** Cash received minus the amount; below zero is still short. */
  change: number | null
  balanceAfter: number
}

/**
 * What a payment does to a bill before it is saved. Only someone in a bed may
 * pay more than the balance, as a deposit.
 */
export function planPayment(input: {
  balance: number
  /** Null pays the whole balance. */
  typedAmount: number | null
  cashReceived: number | null
  mayPayAhead: boolean
}): PaymentPlan {
  const amount = input.typedAmount ?? Math.max(0, input.balance)
  return {
    amount,
    problem:
      amount <= 0
        ? 'no_amount'
        : !input.mayPayAhead && amount > input.balance
          ? 'above_balance'
          : null,
    change:
      input.cashReceived === null
        ? null
        : computeChangeDue(amount, input.cashReceived),
    balanceAfter: input.balance - amount,
  }
}

const MINUTE_MS = 60_000

/** How long a request to a phone has been waiting, and what that allows. */
export function paymentRequestAge(
  askedAt: string,
  now: Date,
): {
  /** Under 5 minutes: wait before paying another way. */
  justSent: boolean
  /** After 10 minutes a second request may be sent. */
  mayReplace: boolean
} {
  const age = now.getTime() - Date.parse(askedAt)
  return { justSent: age < 5 * MINUTE_MS, mayReplace: age >= 10 * MINUTE_MS }
}

export interface ClosingCandidatePayment {
  id: string
  kind: 'payment' | 'deposit' | 'refund' | 'correction'
  method: string
  amount: number
  corrects_payment_id: string | null
  closing_id: string | null
  created_by: string
  device_id: string
  created_at?: string
}

export interface MethodTotalsRow {
  method: string
  received: number
  refunds: number
  expected: number
  paymentCount?: number
  refundCount?: number
}

export interface CashClosingPreview {
  paymentIdsToClose: string[]
  expectedRows: MethodTotalsRow[]
  expectedByMethod: Record<string, number>
  expectedCash: number
  correctionsByMethod: Record<string, number>
  hasCorrections: boolean
  otherDeviceIdsWithOpenPayments: string[]
  periodStart: string | null
}

export function resolvePaymentClosingOwner(
  p: ClosingCandidatePayment,
  byId: ReadonlyMap<string, ClosingCandidatePayment>,
): {
  ownerStaff: string
  ownerDevice: string
  countsInCorrectionsOnly: boolean
} {
  let ownerStaff = p.created_by
  let ownerDevice = p.device_id
  let countsInCorrectionsOnly = false

  if (p.kind !== 'refund' && p.corrects_payment_id !== null) {
    const directParent = byId.get(p.corrects_payment_id)
    let cur: ClosingCandidatePayment | undefined = p
    let root: ClosingCandidatePayment | null = null
    const seen = new Set<string>()
    while (cur && cur.corrects_payment_id && !seen.has(cur.id)) {
      seen.add(cur.id)
      const parent = byId.get(cur.corrects_payment_id)
      if (!parent) {
        root = null
        break
      }
      if (parent.closing_id !== null || !parent.corrects_payment_id) {
        root = parent
        break
      }
      cur = parent
    }
    if (directParent !== undefined && directParent.closing_id !== null) {
      ownerStaff = p.created_by
      ownerDevice = p.device_id
      countsInCorrectionsOnly = true
    } else if (root && root.closing_id !== null) {
      ownerStaff = p.created_by
      ownerDevice = p.device_id
      countsInCorrectionsOnly = true
    } else if (root) {
      ownerStaff = root.created_by
      ownerDevice = root.device_id
    }
  }

  return { ownerStaff, ownerDevice, countsInCorrectionsOnly }
}

export function computeCashClosingPreview(
  allPayments: readonly ClosingCandidatePayment[],
  staffId: string,
  deviceId: string,
  clinicMethods: readonly string[],
): CashClosingPreview {
  const byId = new Map<string, ClosingCandidatePayment>()
  for (const p of allPayments) {
    byId.set(p.id, p)
  }

  const expectedByMethod: Record<string, number> = {}
  const receivedByMethod: Record<string, number> = {}
  const refundsByMethod: Record<string, number> = {}
  const paymentCountByMethod: Record<string, number> = {}
  const refundCountByMethod: Record<string, number> = {}
  const correctionsByMethod: Record<string, number> = {}
  const paymentIdsToClose: string[] = []
  const otherDevices = new Set<string>()
  let periodStart: string | null = null

  for (const p of allPayments) {
    if (p.closing_id !== null) continue

    const { ownerStaff, ownerDevice, countsInCorrectionsOnly } =
      resolvePaymentClosingOwner(p, byId)

    if (ownerStaff !== staffId) continue
    if (ownerDevice !== deviceId) {
      otherDevices.add(ownerDevice)
      continue
    }

    paymentIdsToClose.push(p.id)
    if (p.created_at && (periodStart === null || p.created_at < periodStart)) {
      periodStart = p.created_at
    }
    if (countsInCorrectionsOnly) {
      correctionsByMethod[p.method] =
        (correctionsByMethod[p.method] ?? 0) + p.amount
    } else {
      expectedByMethod[p.method] = (expectedByMethod[p.method] ?? 0) + p.amount
      if (p.kind === 'correction' || p.amount >= 0) {
        receivedByMethod[p.method] =
          (receivedByMethod[p.method] ?? 0) + p.amount
        if (p.kind === 'payment' || p.kind === 'deposit') {
          paymentCountByMethod[p.method] =
            (paymentCountByMethod[p.method] ?? 0) + 1
        }
      } else {
        refundsByMethod[p.method] =
          (refundsByMethod[p.method] ?? 0) + Math.abs(p.amount)
        if (p.kind === 'refund') {
          refundCountByMethod[p.method] =
            (refundCountByMethod[p.method] ?? 0) + 1
        }
      }
    }
  }

  const orderedMethods = new Set<string>(clinicMethods)
  for (const m of Object.keys(expectedByMethod)) {
    orderedMethods.add(m)
  }

  const expectedRows: MethodTotalsRow[] = Array.from(orderedMethods).map(
    (method) => ({
      method,
      received: receivedByMethod[method] ?? 0,
      refunds: refundsByMethod[method] ?? 0,
      expected: expectedByMethod[method] ?? 0,
      paymentCount: paymentCountByMethod[method] ?? 0,
      refundCount: refundCountByMethod[method] ?? 0,
    }),
  )

  return {
    paymentIdsToClose,
    expectedRows,
    expectedByMethod,
    expectedCash: expectedByMethod.cash ?? 0,
    correctionsByMethod,
    hasCorrections: Object.keys(correctionsByMethod).length > 0,
    otherDeviceIdsWithOpenPayments: Array.from(otherDevices),
    periodStart,
  }
}

export interface ClosedPayment {
  id: string
  method: string
  kind: ClosingCandidatePayment['kind']
  amount: number
  corrects_payment_id: string | null
}

/**
 * Totals of each method of a shift that is already closed, counted from its
 * payments as on the day of closing. A correction of an older shift stands in
 * the corrections of the closing and not here. Where the payments no longer
 * add up to what was saved, the saved sum counts and the numbers stay out.
 */
export function closedShiftRows(
  expectedByMethod: Readonly<Record<string, number>>,
  payments: readonly ClosedPayment[],
  clinicMethods: readonly string[],
): MethodTotalsRow[] {
  const ids = new Set(payments.map((p) => p.id))
  const own = payments.filter(
    (p) =>
      p.kind === 'refund' ||
      p.corrects_payment_id === null ||
      ids.has(p.corrects_payment_id),
  )
  const methods = new Set([...clinicMethods, ...Object.keys(expectedByMethod)])
  return Array.from(methods).map((method) => {
    const expected = expectedByMethod[method] ?? 0
    const mine = own.filter((p) => p.method === method)
    const back = mine.filter((p) => p.kind !== 'correction' && p.amount < 0)
    const refunds = back.reduce((sum, p) => sum - p.amount, 0)
    const received = mine.reduce((sum, p) => sum + p.amount, 0) + refunds
    if (received - refunds !== expected) {
      return { method, received: expected, refunds: 0, expected }
    }
    return {
      method,
      received,
      refunds,
      expected,
      paymentCount: mine.filter(
        (p) => (p.kind === 'payment' || p.kind === 'deposit') && p.amount >= 0,
      ).length,
      refundCount: back.filter((p) => p.kind === 'refund').length,
    }
  })
}

export interface ShiftTotals {
  paymentCount: number
  received: number
  refundCount: number
  refunds: number
  net: number
}

export function shiftTotals(rows: readonly MethodTotalsRow[]): ShiftTotals {
  return rows.reduce<ShiftTotals>(
    (sum, row) => ({
      paymentCount: sum.paymentCount + (row.paymentCount ?? 0),
      received: sum.received + row.received,
      refundCount: sum.refundCount + (row.refundCount ?? 0),
      refunds: sum.refunds + row.refunds,
      net: sum.net + row.expected,
    }),
    { paymentCount: 0, received: 0, refundCount: 0, refunds: 0, net: 0 },
  )
}

export type VisitPaymentStatusLabel = VisitPaymentStatus

/** Cash handed over against what the cashier counted when closing. */
export function compareReceivedCash(input: {
  countedCash: number
  /** Null while nothing is typed. */
  received: number | null
  isCorrection: boolean
}): { difference: number | null; needsReason: boolean } {
  const difference =
    input.received === null ? null : input.received - input.countedCash
  return {
    difference,
    needsReason:
      input.isCorrection || (difference !== null && difference !== 0),
  }
}
