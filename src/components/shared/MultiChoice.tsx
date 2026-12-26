import { CheckIcon } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface MultiChoiceOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
}

export interface MultiChoiceProps<T extends string = string> {
  options: readonly MultiChoiceOption<T>[]
  values: readonly T[]
  onChange: (nextValues: T[]) => void
  ariaLabel: string
  className?: string
}

export function MultiChoice<T extends string = string>({
  options,
  values,
  onChange,
  ariaLabel,
  className,
}: MultiChoiceProps<T>) {
  const toggleValue = (val: T) => {
    if (values.includes(val)) {
      onChange(values.filter((v) => v !== val))
    } else {
      onChange([...values, val])
    }
  }

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-slot="multi-choice"
      className={cn('flex flex-wrap items-center gap-2', className)}
    >
      {options.map((option) => {
        const selected = values.includes(option.value)
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            disabled={option.disabled}
            onClick={() => toggleValue(option.value)}
            className={cn(
              'inline-flex h-control items-center justify-center gap-1.5 rounded-md px-3 text-base whitespace-nowrap transition-colors duration-100 active:translate-y-px outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-info-bg disabled:text-ink-quiet disabled:border-line',
              selected
                ? 'border-2 border-main bg-main-soft font-bold text-main-dark'
                : 'border border-control bg-surface font-semibold text-ink hover:bg-page',
            )}
          >
            {selected ? <CheckIcon className="size-4 shrink-0" /> : null}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
