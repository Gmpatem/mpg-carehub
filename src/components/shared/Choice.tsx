import { useRef } from 'react'
import { cn } from '@/lib/cn'
import type { BrandColour } from '@/config/brand'

export interface ChoiceOption<T extends string = string> {
  /** Machine value of the option. */
  value: T
  /** Visible option label. */
  label: string
  /** Optional hospital colour code to display a colour dot. */
  brandColour?: BrandColour
  /** Optional disabled state for an option. */
  disabled?: boolean
}

export interface ChoiceProps<T extends string = string> {
  /** Two to seven short options. */
  options: readonly ChoiceOption<T>[]
  /** Currently selected value. */
  value: T
  /** Called when the user selects another option. */
  onChange: (value: T) => void
  /** Accessible group label. */
  ariaLabel: string
  /** Stretch options equally on one row (e.g. language switcher in menu). */
  equalWidth?: boolean
  /** Arrange options in a uniform two-column grid. */
  columns?: 2
  appearance?: 'button' | 'radio'
  className?: string
}

export function Choice<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  equalWidth = false,
  columns,
  appearance = 'button',
  className,
}: ChoiceProps<T>) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const enabledIndices = options
    .map((opt, idx) => (opt.disabled ? -1 : idx))
    .filter((idx) => idx !== -1)
  const activeIndex = options.findIndex(
    (opt) => opt.value === value && !opt.disabled,
  )
  const tabbableIndex =
    activeIndex !== -1 ? activeIndex : (enabledIndices[0] ?? 0)

  const moveFocusAndSelect = (targetIndex: number) => {
    const targetOption = options[targetIndex]
    if (!targetOption || targetOption.disabled) return
    onChange(targetOption.value)
    buttonRefs.current[targetIndex]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-slot="choice"
      className={cn(
        columns === 2 ? 'grid grid-cols-2 gap-2' : 'flex items-center gap-2',
        columns !== 2 && (equalWidth ? 'flex-nowrap' : 'flex-wrap'),
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={index === tabbableIndex ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (enabledIndices.length === 0) return
              const pos = enabledIndices.indexOf(index)
              if (pos === -1) return
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                const next = enabledIndices[(pos + 1) % enabledIndices.length]
                moveFocusAndSelect(next)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                const prev =
                  enabledIndices[
                    (pos - 1 + enabledIndices.length) % enabledIndices.length
                  ]
                moveFocusAndSelect(prev)
              } else if (event.key === 'Home') {
                event.preventDefault()
                moveFocusAndSelect(enabledIndices[0])
              } else if (event.key === 'End') {
                event.preventDefault()
                moveFocusAndSelect(enabledIndices[enabledIndices.length - 1])
              }
            }}
            className={cn(
              'inline-flex h-control items-center justify-center gap-2 rounded-md text-base whitespace-nowrap transition-colors duration-100 active:translate-y-px outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-info-bg disabled:text-ink-quiet disabled:border-line',
              appearance === 'radio'
                ? 'justify-start px-0 mr-8 font-normal border-0 bg-transparent'
                : equalWidth
                  ? 'flex-1 px-2'
                  : 'px-4',
              appearance !== 'radio' &&
                (selected
                  ? 'border-2 border-main bg-main-soft font-bold text-main-dark'
                  : 'border border-control bg-surface font-semibold text-ink hover:bg-page'),
            )}
          >
            {appearance === 'radio' ? (
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center rounded-full border-2',
                  selected ? 'border-main' : 'border-ink-quiet',
                )}
              >
                {selected ? (
                  <span className="size-2 rounded-full bg-main" />
                ) : null}
              </span>
            ) : null}
            {option.brandColour ? (
              <span
                aria-hidden="true"
                data-brand={option.brandColour}
                className="size-3 shrink-0 rounded-full bg-main"
              />
            ) : null}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
