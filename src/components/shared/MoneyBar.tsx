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
}

const SEGMENT_CLASS: Record<MoneyBarKind, string> = {
  cash: 'bg-chart-cash',
  mtn: 'bg-chart-mtn',
  orange: 'bg-chart-orange',
}

export function MoneyBar({
  title,
  totalText,
  currency,
  comparisonText,
  parts,
  className,
}: MoneyBarProps) {
  const positiveParts = parts.filter((p) => p.amount > 0)
  const positiveSum = positiveParts.reduce((s, p) => s + p.amount, 0)

  return (
    <div data-slot="money-bar" className={cn('flex flex-col gap-2', className)}>
      <div className="text-sm font-semibold text-ink-quiet">{title}</div>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-4xl font-bold text-ink tabular-nums">
          {totalText}
        </span>
        <span className="text-lg font-medium text-ink-quiet">{currency}</span>
      </div>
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
                key={p.kind}
                className={cn('h-full rounded-sm', SEGMENT_CLASS[p.kind])}
                style={{ width: `${(p.amount / positiveSum) * 100}%` }}
              />
            ))
          : null}
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
        {parts.map((p) => (
          <div key={p.kind} className="flex flex-col">
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-quiet">
              <span
                aria-hidden
                className={cn('h-2.5 w-2.5 rounded-sm', SEGMENT_CLASS[p.kind])}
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
