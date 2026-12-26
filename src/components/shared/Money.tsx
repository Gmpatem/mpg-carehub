import { cn } from '@/lib/cn'
import { formatMoney } from '@/lib/money'

export interface MoneyProps {
  /** Integer amount in the currency's smallest unit. */
  amount: number
  /** ISO 4217 currency code passed from hospital settings. */
  currency: string
  /** Language code for number grouping (e.g. "en" or "fr"). */
  locale?: string
  /** Whether to append the currency code after the formatted number. */
  showCurrency?: boolean
  /** Visual scale matching Design section 4. "normal" inherits the parent size and weight. */
  size?: 'normal' | 'total' | 'balance'
  className?: string
}

const sizeClasses: Record<NonNullable<MoneyProps['size']>, string> = {
  normal: '',
  total: 'text-lg font-semibold',
  balance: 'text-4xl font-bold',
}

export function Money({
  amount,
  currency,
  locale = 'en',
  showCurrency = false,
  size = 'normal',
  className,
}: MoneyProps) {
  return (
    <span className={cn('tabular-nums', sizeClasses[size], className)}>
      {formatMoney(amount, currency, locale, showCurrency)}
    </span>
  )
}
