import {
  canReceiveCashWithFallback,
  type ActiveStaffSummary,
} from '@/rules/permissions'

/** Only pending physical cash that this person may receive, never their own closing. */
export function treasurerPendingCash(
  closings: readonly { cashier_id: string; counted_cash: number }[],
  staffId: string,
  roles: readonly string[],
  receiver: 'accountant' | 'treasurer' | 'both',
  activeStaff: readonly ActiveStaffSummary[],
): { count: number; amount: number } {
  let count = 0
  let amount = 0
  if (!staffId) return { count, amount }
  for (const closing of closings) {
    if (
      closing.cashier_id === staffId ||
      !canReceiveCashWithFallback(
        roles,
        receiver,
        activeStaff,
        closing.cashier_id,
      )
    )
      continue
    count += 1
    amount += closing.counted_cash
  }
  return { count, amount }
}
