import { cn } from '@/lib/cn'

export interface DayColumnItem {
  key: string
  dayLabel: string
  amount: number
  formattedAmount: string
  /** Exact value for keyboard and hover when the visible label is abbreviated. */
  accessibleAmount?: string
  isToday?: boolean
}

export interface DayColumnsProps {
  title: string
  days: readonly DayColumnItem[]
  className?: string
  /** Full-width chart used in the approved office dashboard. */
  variant?: 'compact' | 'dashboard'
  onOpenDay?: (key: string) => void
  description?: string
  locale?: string
  /** Short plot for an executive overview beside its financial summary. */
  shortPlot?: boolean
}

export function DayColumns({
  title,
  days,
  className,
  variant = 'compact',
  onOpenDay,
  description,
  locale = 'en',
  shortPlot = false,
}: DayColumnsProps) {
  const maxVal = Math.max(1, ...days.map((d) => d.amount))

  return (
    <div
      data-slot="day-columns"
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
      {description ? (
        <p className="text-sm text-ink-quiet">{description}</p>
      ) : null}
      <div
        className={cn(
          'flex items-end gap-2.5 pt-2',
          variant === 'dashboard' &&
            'relative flex-1 justify-around pt-6 pl-10',
        )}
      >
        {variant === 'dashboard' ? (
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-6',
              shortPlot ? 'h-32' : 'h-48',
            )}
          >
            {[1, 2 / 3, 1 / 3, 0].map((fraction) => (
              <div
                key={fraction}
                className="absolute inset-x-0 flex translate-y-1/2 items-center gap-2"
                style={{ bottom: `${fraction * 100}%` }}
              >
                <span className="w-8 text-xs text-ink-quiet">
                  {new Intl.NumberFormat(locale, {
                    notation: 'compact',
                    maximumFractionDigits: 0,
                  }).format(Math.round(maxVal * fraction))}
                </span>
                <span className="flex-1 border-t border-line" />
              </div>
            ))}
          </div>
        ) : null}
        {days.map((d) => {
          const pct = Math.max(
            d.amount > 0 ? 8 : 2,
            Math.round((d.amount / maxVal) * 100),
          )
          return (
            <button
              key={d.key}
              type="button"
              title={`${d.dayLabel}: ${d.accessibleAmount ?? d.formattedAmount}`}
              aria-label={`${d.dayLabel}: ${d.accessibleAmount ?? d.formattedAmount}`}
              onClick={() => onOpenDay?.(d.key)}
              className={cn(
                'group flex flex-col items-center gap-1.5 rounded-sm outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
                variant === 'dashboard' && 'min-w-0 flex-1',
              )}
            >
              <div
                className={cn(
                  'relative flex items-end',
                  variant === 'dashboard'
                    ? cn(
                        'w-full justify-center border-b border-line',
                        shortPlot ? 'h-32' : 'h-48',
                      )
                    : 'h-24 w-6',
                )}
              >
                <div
                  className={cn(
                    'relative rounded-sm transition-colors duration-[var(--time-press)]',
                    variant === 'dashboard' ? 'w-3/5' : 'w-6',
                    d.isToday
                      ? 'bg-main'
                      : 'bg-field-ring group-hover:bg-main-dark/45',
                  )}
                  style={{
                    height: `${variant === 'dashboard' && d.amount <= 0 ? 0 : pct}%`,
                  }}
                >
                  {variant === 'dashboard' ? (
                    <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-2 text-xs font-semibold whitespace-nowrap text-ink-quiet">
                      {d.formattedAmount}
                    </span>
                  ) : null}
                </div>
              </div>
              <span
                className={cn(
                  'text-xs',
                  d.isToday ? 'font-bold text-ink' : 'text-ink-quiet',
                )}
              >
                {d.dayLabel}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
