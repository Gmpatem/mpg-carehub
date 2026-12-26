import { cn } from '@/lib/cn'

export interface DayColumnItem {
  key: string
  dayLabel: string
  amount: number
  formattedAmount: string
  isToday?: boolean
}

export interface DayColumnsProps {
  title: string
  days: readonly DayColumnItem[]
  className?: string
}

export function DayColumns({ title, days, className }: DayColumnsProps) {
  const maxVal = Math.max(1, ...days.map((d) => d.amount))

  return (
    <div
      data-slot="day-columns"
      className={cn('flex flex-col gap-2', className)}
    >
      <div className="text-sm font-semibold text-ink-quiet">{title}</div>
      <div className="flex items-end gap-2.5 pt-2">
        {days.map((d) => {
          const pct = Math.max(
            d.amount > 0 ? 8 : 2,
            Math.round((d.amount / maxVal) * 100),
          )
          return (
            <button
              key={d.key}
              type="button"
              title={`${d.dayLabel}: ${d.formattedAmount}`}
              aria-label={`${d.dayLabel}: ${d.formattedAmount}`}
              className="group flex flex-col items-center gap-1.5 rounded-sm outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
            >
              <div className="relative flex h-24 w-6 items-end">
                <div
                  className={cn(
                    'w-6 rounded-sm transition-colors duration-[var(--time-press)]',
                    d.isToday
                      ? 'bg-main'
                      : 'bg-field-ring group-hover:bg-main-dark/45',
                  )}
                  style={{ height: `${pct}%` }}
                />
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
