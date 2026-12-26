import { cn } from '@/lib/cn'

export interface TabOption<T extends string = string> {
  value: T
  label: string
  badge?: number
}

export interface TabsProps<T extends string = string> {
  ariaLabel: string
  value: T
  options: readonly TabOption<T>[]
  onChange: (value: T) => void
  equalWidth?: boolean
  className?: string
}

export function Tabs<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  equalWidth = true,
  className,
}: TabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-slot="tabs"
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md bg-info-bg p-1',
        equalWidth && 'w-full',
        className,
      )}
    >
      {options.map((opt) => {
        const selected = opt.value === value
        const showBadge = typeof opt.badge === 'number' && opt.badge > 0
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex min-h-control-sm items-center justify-center gap-1.5 rounded-sm px-3 text-sm whitespace-nowrap transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
              equalWidth && 'min-w-0 flex-1',
              selected
                ? 'bg-surface font-semibold text-ink'
                : 'font-medium text-ink-quiet hover:text-ink',
            )}
          >
            <span className="truncate">{opt.label}</span>
            {showBadge ? (
              <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-badge px-1.5 py-0.5 text-xs font-bold text-badge-ink tabular-nums">
                {opt.badge! > 99 ? '99+' : opt.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
