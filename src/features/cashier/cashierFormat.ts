import type { TFunction } from 'i18next'
import type { StatusTone } from '@/components/shared/Status'
import type { VisitPaymentStatus } from '@/rules/patients'

export function paymentMethodLabel(
  t: TFunction<'cashier'>,
  method: string,
): string {
  switch (method) {
    case 'cash':
      return t('methods.cash')
    case 'mtn_momo':
      return t('methods.mtn_momo')
    case 'orange_money':
      return t('methods.orange_money')
    case 'card':
      return t('methods.card')
    case 'bank_transfer':
      return t('methods.bank_transfer')
    default:
      return method
  }
}

export function billStatusTone(status: VisitPaymentStatus): StatusTone {
  switch (status) {
    case 'paid':
      return 'ok'
    case 'part_paid':
      return 'warn'
    case 'credit':
      return 'info'
    case 'unpaid':
    default:
      return 'bad'
  }
}
