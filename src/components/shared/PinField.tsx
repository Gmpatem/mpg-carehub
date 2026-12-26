import { useEffect, useRef } from 'react'
import { cn } from '@/lib/cn'

export interface PinFieldProps {
  /** Label shown above the 4 PIN boxes. */
  label: string
  /** Current 0..4 digit string. */
  value: string
  onChange: (next: string) => void
  /** Fired as soon as the 4th digit is typed. */
  onComplete?: (pin: string) => void
  error?: string
  disabled?: boolean
  autoFocus?: boolean
  className?: string
}

export function PinField({
  label,
  value,
  onChange,
  onComplete,
  error,
  disabled = false,
  autoFocus = false,
  className,
}: PinFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const prevErrorRef = useRef<string | undefined>(error)
  const digits = value.replace(/\D+/g, '').slice(0, 4)

  useEffect(() => {
    const prevError = prevErrorRef.current
    prevErrorRef.current = error
    if (error && error !== prevError) {
      if (digits.length > 0) {
        onChange('')
      }
      if (!disabled) {
        inputRef.current?.focus()
      }
    }
  }, [error, digits.length, disabled, onChange])

  return (
    <div data-slot="pin-field" className={cn('flex flex-col gap-2', className)}>
      <span className="text-base font-semibold text-ink">{label}</span>

      <div
        onClick={() => inputRef.current?.focus()}
        className="relative flex w-fit items-center gap-2"
      >
        <input
          ref={inputRef}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          disabled={disabled}
          autoFocus={autoFocus}
          value={digits}
          onChange={(event) => {
            const next = event.target.value.replace(/\D+/g, '').slice(0, 4)
            onChange(next)
            if (next.length === 4) {
              onComplete?.(next)
            }
          }}
          className="peer absolute inset-0 size-full cursor-pointer opacity-0"
        />
        {[0, 1, 2, 3].map((index) => {
          const filled = index < digits.length
          const isCurrent = index === Math.min(digits.length, 3)
          return (
            <div
              key={index}
              aria-hidden="true"
              className={cn(
                'flex h-control-lg w-control items-center justify-center rounded-md border bg-surface text-2xl font-bold text-ink',
                error
                  ? 'border-2 border-danger ring-3 ring-field-ring-bad'
                  : 'border-control peer-focus-visible:border-control',
                !error &&
                  isCurrent &&
                  'peer-focus-visible:border-2 peer-focus-visible:border-main peer-focus-visible:ring-3 peer-focus-visible:ring-field-ring',
                disabled && 'bg-info-bg text-ink-quiet border-line',
              )}
            >
              {filled ? '\u2022' : ''}
            </div>
          )
        })}
      </div>

      {error ? <p className="text-sm font-bold text-bad-ink">{error}</p> : null}
    </div>
  )
}
