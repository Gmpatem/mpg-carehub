import { cn } from '@/lib/cn'

export type MoneyBarKind = 'cash' | 'mtn' | 'orange'

export interface MoneyBarPart {
  kind: MoneyBarKind
  label: string
  amount: number
  formattedAmount: string
}

export interface MoneyBarProps {
  /** Heading label such as "Received today". */
  title: string
  /** Formatted total amount, e.g. "155,600". */
  totalText: string
  /** Currency code displayed beside the total, e.g. "XAF". */
  currency: string
  /** Comparison line such as "17,400 more than yesterday". */
  comparisonText?: string
  /** Ordered parts: cash, mtn, orange. Parts with amount <= 0 are omitted from the bar only. */
  parts: readonly MoneyBarPart[]
  className?: string
  /** The approved Home payment-method panel omits the repeated total. */
  variant?: 'summary' | 'dashboard' | 'executive'
}

const SEGMENT_CLASS: Record<MoneyBarKind, string> = {
  cash: 'bg-chart-cash',
  mtn: 'bg-chart-mtn',
  orange: 'bg-chart-orange',
}
const DASHBOARD_SEGMENT_CLASS: Record<MoneyBarKind, string> = {
  cash: 'bg-chart-office-cash',
  mtn: 'bg-chart-office-mtn',
  orange: 'bg-chart-office-orange',
}

export function MoneyBar({
  title,
  totalText,
  currency,
  comparisonText,
  parts,
  className,
  variant = 'summary',
}: MoneyBarProps) {
  const positiveParts = parts.filter((p) => p.amount > 0)
  const segmentClass =
    variant === 'dashboard' || variant === 'executive'
      ? DASHBOARD_SEGMENT_CLASS
      : SEGMENT_CLASS
  const positiveSum = positiveParts.reduce((s, p) => s + p.amount, 0)

  return (
    <div
      data-slot="money-bar"
      className={cn(
        'flex flex-col gap-2',
        variant === 'dashboard' &&
          'h-full rounded-md border border-line bg-surface p-5',
        className,
      )}
    >
      <h2
        className={cn(
          variant === 'dashboard'
            ? 'text-lg font-bold text-ink'
            : 'text-sm font-semibold text-ink-quiet',
        )}
      >
        {title}
      </h2>
      {variant !== 'dashboard' ? (
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-4xl font-bold text-ink tabular-nums">
            {totalText}
          </span>
          <span className="text-lg font-medium text-ink-quiet">{currency}</span>
        </div>
      ) : null}
      {comparisonText ? (
        <div className="text-sm text-ink-quiet">{comparisonText}</div>
      ) : null}

      <div
        role="img"
        aria-label={parts
          .map((p) => `${p.label}: ${p.formattedAmount}`)
          .join(', ')}
        className="mt-1 flex h-3.5 w-full gap-0.5 overflow-hidden rounded-sm bg-info-bg"
      >
        {positiveSum > 0
          ? positiveParts.map((p) => (
              <div
                key={p.label}
                className={cn('h-full rounded-sm', segmentClass[p.kind])}
                style={{ width: `${(p.amount / positiveSum) * 100}%` }}
              />
            ))
          : null}
      </div>

      <div
        className={cn(
          variant === 'dashboard'
            ? 'flex flex-col pt-2'
            : 'flex flex-wrap gap-x-5 gap-y-1.5 pt-1',
        )}
      >
        {parts.map((p) => (
          <div
            key={p.label}
            className={cn(
              variant === 'dashboard'
                ? 'flex items-center justify-between gap-3 border-b border-line py-4'
                : 'flex flex-col',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-quiet">
              <span
                aria-hidden
                className={cn('h-2.5 w-2.5 rounded-sm', segmentClass[p.kind])}
              />
              <span>{p.label}</span>
            </span>
            <span className="text-base font-bold text-ink tabular-nums">
              {p.formattedAmount}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
