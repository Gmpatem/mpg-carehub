import { cn } from '@/lib/cn'
import { MinusIcon, PlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export interface QuantityProps {
  /** Current integer quantity (minimum 1). */
  value: number
  /** Called with the new integer quantity. */
  onChange?: (next: number) => void
  /** Unsaved items show controls; saved items show plain text. */
  editable?: boolean
  /** Minimum allowed integer quantity (default 1). */
  min?: number
  /** Accessible labels supplied from i18n. */
  decreaseLabel: string
  increaseLabel: string
  inputLabel: string
  className?: string
}

export function Quantity({
  value,
  onChange,
  editable = true,
  min = 1,
  decreaseLabel,
  increaseLabel,
  inputLabel,
  className,
}: QuantityProps) {
  if (!editable) {
    return (
      <span
        data-slot="quantity-static"
        className={cn(
          'inline-flex min-h-control-sm items-center justify-center px-2 text-base font-semibold tabular-nums text-ink',
          className,
        )}
      >
        {value}
      </span>
    )
  }

  const clamp = (raw: number) => {
    if (!Number.isFinite(raw)) return min
    return Math.max(min, Math.trunc(raw))
  }

  return (
    <div
      data-slot="quantity"
      className={cn('inline-flex items-center gap-1', className)}
    >
      <Button
        type="button"
        variant="other"
        size="icon-sm"
        className="max-sm:min-h-11 max-sm:min-w-11"
        aria-label={decreaseLabel}
        disabled={value <= min}
        onClick={() => onChange?.(clamp(value - 1))}
      >
        <MinusIcon />
      </Button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={inputLabel}
        value={String(value)}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D+/g, '')
          if (!digits) return
          onChange?.(clamp(Number(digits)))
        }}
        onBlur={(event) => {
          const parsed = Number(event.target.value.replace(/\D+/g, ''))
          onChange?.(clamp(parsed || min))
        }}
        className="h-control-sm w-control-sm rounded-md border border-control bg-surface text-center text-base font-semibold tabular-nums text-ink outline-none focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring max-sm:h-11 max-sm:w-12"
      />
      <Button
        type="button"
        variant="other"
        size="icon-sm"
        className="max-sm:min-h-11 max-sm:min-w-11"
        aria-label={increaseLabel}
        onClick={() => onChange?.(clamp(value + 1))}
      >
        <PlusIcon />
      </Button>
    </div>
  )
}
