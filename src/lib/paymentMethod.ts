import type { TFunction } from 'i18next'

export function paymentMethodLabel(
  t: TFunction<readonly ['reports', 'cashier'] | 'cashier'>,
  method: string,
): string {
  switch (method) {
    case 'cash':
      return t('cashier:methods.cash')
    case 'mtn_momo':
      return t('cashier:methods.mtn_momo')
    case 'orange_money':
      return t('cashier:methods.orange_money')
    default:
      return method
  }
}
