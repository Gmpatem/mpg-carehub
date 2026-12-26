import { useRef } from 'react'
import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface MethodTileOption<T extends string = string> {
  value: T
  label: string
  icon?: React.ReactNode
  hint?: string
  disabled?: boolean
}

export interface MethodTilesProps<T extends string = string> {
  ariaLabel: string
  value: T
  options: readonly MethodTileOption<T>[]
  onChange: (value: T) => void
  /** 'start' puts name and price at the left (rooms), 'center' is for ways of paying. */
  align?: 'center' | 'start'
  className?: string
}

/**
 * Payment method tiles (Cash, MTN MoMo, Orange Money).
 * Keyboard accessible radiogroup with single Tab stop and arrow keys.
 */
export function MethodTiles<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  align = 'center',
  className,
}: MethodTilesProps<T>) {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([])

  const chosenIdx = options.findIndex((opt) => opt.value === value)
  const tabStopIdx = Math.max(0, chosenIdx)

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
      role="radiogroup"
      aria-label={ariaLabel}
      data-slot="method-tiles"
      className={cn('grid grid-cols-3 gap-2', className)}
    >
      {options.map((opt, idx) => {
        const selected = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonsRef.current[idx] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={idx === tabStopIdx ? 0 : -1}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                move(idx, 1)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(idx, -1)
              }
            }}
            className={cn(
              'flex min-h-control min-w-0 flex-col justify-center rounded-md border transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-disabled-bg disabled:text-disabled-ink',
              align === 'start'
                ? 'items-start gap-2 px-3 py-3 text-left'
                : 'items-center gap-2 px-1.5 text-center',
              opt.icon && 'min-h-method',
              selected
                ? 'border-main bg-main-chosen-bg font-semibold text-main-dark'
                : 'border-field-edge bg-surface font-medium text-ink hover:bg-page',
            )}
          >
            {opt.icon ? (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">
                {opt.icon}
              </span>
            ) : null}
            <span
              className={cn(
                'w-full truncate',
                align === 'start'
                  ? 'text-item font-bold'
                  : 'text-table font-semibold',
              )}
            >
              {opt.label}
            </span>
            {opt.hint ? (
              <span className="w-full truncate text-label font-normal text-ink-quiet">
                {opt.hint}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
