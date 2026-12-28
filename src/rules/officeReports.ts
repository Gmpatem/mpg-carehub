import { datePartsInTimeZone } from '@/lib/format'
import {
  isClosingWaitingHandover,
  resolveEffectiveHandover,
  type HandoverLike,
} from '@/rules/reports'

export interface SubmittedDay {
  id: string
  dayKey: string
  cashierCount: number
  pharmacyCount: number
  counted: number
  received: number
  waiting: number
  hasDifference: boolean
}

/** Operational shifts belong to closing date; financial receipts continue to use payment date. */
export function groupSubmittedShifts(
  closings: readonly {
    id: string
    closed_at: string
    counted_cash: number
    difference: number
    expected_by_method: Record<string, number>
  }[],
  pharmacyShifts: readonly { closed_at: string }[],
  handovers: ReadonlyMap<string, readonly HandoverLike[]>,
  clinic: { cash_handover_enabled?: boolean; cash_handover_from?: string },
  timeZone: string,
): SubmittedDay[] {
  const groups = new Map<string, SubmittedDay>()
  const rowFor = (iso: string) => {
    const d = datePartsInTimeZone(new Date(iso), timeZone)
    const key = `${d.year}-${String(d.month + 1).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
    let row = groups.get(key)
    if (!row) {
      row = {
        id: key,
        dayKey: key,
        cashierCount: 0,
        pharmacyCount: 0,
        counted: 0,
        received: 0,
        waiting: 0,
        hasDifference: false,
      }
      groups.set(key, row)
    }
    return row
  }
  for (const closing of closings) {
    const row = rowFor(closing.closed_at)
    const entries = handovers.get(closing.id) ?? []
    const effective = resolveEffectiveHandover(entries)
    row.cashierCount += 1
    row.counted += closing.counted_cash
    row.received += effective?.amount_received ?? 0
    if (isClosingWaitingHandover(closing, clinic, entries)) row.waiting += 1
    row.hasDifference ||=
      closing.difference !== 0 || (effective?.difference ?? 0) !== 0
  }
  for (const shift of pharmacyShifts) rowFor(shift.closed_at).pharmacyCount += 1
  return [...groups.values()].sort((a, b) => b.dayKey.localeCompare(a.dayKey))
}

/** Physical cash alone belongs to a handover total. */
export function sumCountedCash(
  closings: readonly { counted_cash: number }[],
): number {
  return closings.reduce((sum, c) => sum + c.counted_cash, 0)
}

export function pricedLineTotal(
  quantity: number,
  price: number,
): number | null {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 0 ||
    !Number.isSafeInteger(price) ||
    price < 0 ||
    price > 99_999_999
  )
    return null
  const total = quantity * price
  return Number.isSafeInteger(total) ? total : null
}
