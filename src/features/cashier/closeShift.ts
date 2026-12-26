import type { TFunction } from 'i18next'
import type { CashierRecentClosingRow } from '@/db/cashier'
import type { CashClosingRecord } from '@/db/types'
import type { MethodTotalsRow } from '@/rules/cashier'

/** What one printed shift report holds. */
export interface ShiftPrintJob {
  closing: CashClosingRecord
  rows: readonly MethodTotalsRow[]
  periodFrom: string | null
  deviceLabel: string
}

type Receiver = 'accountant' | 'treasurer' | 'both' | string | null | undefined

/** The receiver as a title: "Accountant". */
export function receiverTitle(t: TFunction, receiver: Receiver): string {
  if (receiver === 'accountant') return t('cashier:closeWs.receiverAccountant')
  if (receiver === 'treasurer') return t('cashier:closeWs.receiverTreasurer')
  return t('cashier:closeWs.receiverBoth')
}

/** The receiver inside a sentence: "the accountant", "au comptable". */
export function receiverInSentence(t: TFunction, receiver: Receiver): string {
  if (receiver === 'accountant') return t('cashier:closeDay.receiverAccountant')
  if (receiver === 'treasurer') return t('cashier:closeDay.receiverTreasurer')
  return t('cashier:closeDay.receiverBoth')
}

export function shiftSteps(t: TFunction, received: boolean) {
  return [
    { label: t('cashier:closeWs.stepShiftClosed'), state: 'done' as const },
    {
      label: t('cashier:closeWs.stepCashHandover'),
      state: received ? ('done' as const) : ('current' as const),
    },
    {
      label: t('cashier:closeWs.stepCashReceived'),
      state: received ? ('done' as const) : ('waiting' as const),
    },
  ]
}

export function expectedCashOf(row: CashierRecentClosingRow): number {
  return row.closing.expected_by_method?.cash ?? 0
}
