import type { PharmacyWaitingRow } from '@/db/pharmacy'
import type { VisitRecord } from '@/db/types'
import { isUnpaidWalkIn } from '@/rules/cashier'

type Translate = (key: string) => string

export interface WaitingStatus {
  tone: 'ok' | 'warn' | 'bad' | 'info'
  label: string
}

export function isAdmittedNow(visit: VisitRecord): boolean {
  return Boolean(visit.admitted_at && !visit.discharged_at)
}

/** Emergencies and admitted patients never wait for a payment. */
export function careComesFirst(visit: VisitRecord): boolean {
  return visit.is_emergency || isAdmittedNow(visit)
}

export function isReadyToGive(row: PharmacyWaitingRow): boolean {
  if (careComesFirst(row.visit)) return true
  if (isUnpaidWalkIn(row.visit, row.totals.paid)) return false
  return row.totals.balance <= 0 || row.totals.paid > 0
}

export function waitingStatus(
  t: Translate,
  visit: VisitRecord,
  money: { paid: number; balance: number; missingPrices: boolean },
): WaitingStatus {
  if (visit.is_emergency) {
    return { tone: 'bad', label: t('pharmacy:status.emergency') }
  }
  if (isAdmittedNow(visit)) {
    return { tone: 'info', label: t('pharmacy:status.admitted') }
  }
  if (isUnpaidWalkIn(visit, money.paid)) {
    return { tone: 'warn', label: t('pharmacy:newList.waitingForPayment') }
  }
  if (money.balance < 0) {
    return { tone: 'info', label: t('pharmacy:status.credit') }
  }
  if (money.balance === 0) {
    return money.missingPrices
      ? { tone: 'warn', label: t('pharmacy:newList.priceNeeded') }
      : { tone: 'ok', label: t('pharmacy:status.paid') }
  }
  return {
    tone: 'warn',
    label: t(
      money.paid > 0 ? 'pharmacy:status.part_paid' : 'pharmacy:status.unpaid',
    ),
  }
}

/** Ready to give first, with the emergencies on top; then the unpaid ones. */
export function sortWaiting(rows: readonly PharmacyWaitingRow[]) {
  return {
    ready: rows
      .filter(isReadyToGive)
      .sort(
        (a, b) => Number(b.visit.is_emergency) - Number(a.visit.is_emergency),
      ),
    unpaid: rows.filter((r) => !isReadyToGive(r)),
  }
}
