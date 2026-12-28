import { useRef } from 'react'
import { cn } from '@/lib/cn'

export interface SegmentOption<T extends string = string> {
  value: T
  label: string
  badge?: number
  /** The badge asks for something to be done. */
  badgeWaits?: boolean
  disabled?: boolean
}

export interface SegmentProps<T extends string = string> {
  ariaLabel: string
  /** Empty text: nothing is chosen yet. */
  value: T | ''
  options: readonly SegmentOption<T>[]
  onChange: (value: T) => void
  /** 'choice' for an answer in a form (Sex, Age unit); 'tabs' switches a view. */
  kind?: 'tabs' | 'choice'
  appearance?: 'default' | 'underline'
  className?: string
}

/**
 * Approved segmented control (e.g. Find / New patient / Walk-in, To pay / Recent).
 * One Tab stop with Left/Right arrow navigation.
 */
export function Segment<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  kind = 'tabs',
  appearance = 'default',
  className,
}: SegmentProps<T>) {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([])

  const chosenIdx = options.findIndex((opt) => opt.value === value)
  const tabStopIdx = chosenIdx === -1 ? 0 : chosenIdx

  const move = (fromIdx: number, delta: number) => {
    if (options.length === 0) return
    let idx = fromIdx
    for (let step = 0; step < options.length; step += 1) {
      idx = (idx + delta + options.length) % options.length
      if (!options[idx]?.disabled) {
        buttonsRef.current[idx]?.focus()
        onChange(options[idx]!.value)
        return
      }
    }
  }

  return (
    <div
      role={kind === 'choice' ? 'radiogroup' : 'tablist'}
      aria-label={ariaLabel}
      data-slot="segment"
      className={cn(
        appearance === 'underline'
          ? 'flex w-full shrink-0 items-center gap-6 border-b border-line'
          : 'inline-flex w-full shrink-0 items-center gap-1 rounded-md border border-line bg-line-soft p-1',
        className,
      )}
    >
      {options.map((opt, idx) => {
        const selected = opt.value === value
        const showBadge = typeof opt.badge === 'number' && opt.badge > 0
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonsRef.current[idx] = el
            }}
            type="button"
            role={kind === 'choice' ? 'radio' : 'tab'}
            aria-selected={kind === 'choice' ? undefined : selected}
            aria-checked={kind === 'choice' ? selected : undefined}
            tabIndex={idx === tabStopIdx ? 0 : -1}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault()
                move(idx, 1)
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                move(idx, -1)
              }
            }}
            className={cn(
              'inline-flex min-h-control-sm min-w-0 flex-auto items-center justify-center gap-1.5 rounded-md px-1.5 text-table whitespace-nowrap transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50',
              appearance === 'underline'
                ? selected
                  ? 'flex-none rounded-none border-b-3 border-main py-3 font-bold text-main'
                  : 'flex-none rounded-none border-b-3 border-transparent py-3 font-medium text-ink-quiet'
                : selected
                  ? 'border border-line bg-surface font-bold text-main-dark'
                  : 'border border-transparent font-medium text-ink-quiet hover:text-ink',
            )}
          >
            <span className="truncate">{opt.label}</span>
            {showBadge ? (
              <span
                className={cn(
                  'inline-flex min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 text-label font-bold tabular-nums',
                  opt.badgeWaits
                    ? 'bg-warn-bg text-warn-ink'
                    : selected
                      ? 'bg-main-chosen-bg text-main-dark'
                      : 'bg-line text-ink-quiet',
                )}
              >
                {opt.badge! > 99 ? '99+' : opt.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
