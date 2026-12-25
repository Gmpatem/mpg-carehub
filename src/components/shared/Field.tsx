import * as React from 'react'
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export interface FieldProps {
  /** Always shown above the field. */
  label: string
  /** Optional input id (auto-generated when omitted). */
  id?: string
  /** Input type; supports "text", "password", "number-formatted", "textarea", etc. */
  type?:
    | 'text'
    | 'password'
    | 'email'
    | 'tel'
    | 'number-formatted'
    | 'textarea'
    | 'date'
    | 'time'
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  /** Optional help line in 14 px quiet ink (also where "Optional" belongs). */
  help?: string
  /** Error message in 14 px bold bad-ink; sets aria-invalid and aria-describedby. */
  error?: string
  /** Locale used for formatting thousands separators on blur. */
  locale?: string
  disabled?: boolean
  autoFocus?: boolean
  autoComplete?: string
  /** Labels for the password Show/Hide button inside the field. */
  showPasswordLabel?: string
  hidePasswordLabel?: string
  /** Optional placeholder inside input or textarea. */
  placeholder?: string
  /** Optional max character count. */
  maxLength?: number
  /** Optional rows for textarea fields. */
  rows?: number
  /** Small left-aligned numeric field (e.g. Age). */
  compact?: boolean
  /** Optional control placed inline beside the input (stays aligned if error shows below). */
  inline?: React.ReactNode
  className?: string
  inputRef?: React.Ref<HTMLInputElement>
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement | HTMLTextAreaElement>
}

function formatThousands(raw: string, locale: string): string {
  const digits = raw.replace(/\D+/g, '')
  if (!digits) return ''
  const intlLocale = locale.startsWith('fr') ? 'fr-FR' : 'en-US'
  return new Intl.NumberFormat(intlLocale, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(Number(digits))
}

export function Field({
  label,
  id,
  type = 'text',
  value,
  onChange,
  onBlur,
  help,
  error,
  locale = 'en',
  disabled = false,
  autoFocus = false,
  autoComplete,
  showPasswordLabel,
  hidePasswordLabel,
  placeholder,
  maxLength,
  rows,
  compact = false,
  inline,
  className,
  inputRef,
  onKeyDown,
}: FieldProps) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const helpId = help ? `${fieldId}-help` : undefined
  const errorId = error ? `${fieldId}-error` : undefined
  const describedBy = [errorId, helpId].filter(Boolean).join(' ') || undefined

  const [passwordVisible, setPasswordVisible] = useState(false)
  const [focused, setFocused] = useState(false)
  const internalInputRef = useRef<HTMLInputElement | null>(null)
  const selectAllPendingRef = useRef(false)
  const suppressNextMouseUpRef = useRef(false)

  const setInputRefs = useCallback(
    (node: HTMLInputElement | null) => {
      internalInputRef.current = node
      if (typeof inputRef === 'function') {
        inputRef(node)
      } else if (inputRef && 'current' in inputRef) {
        ;(inputRef as React.MutableRefObject<HTMLInputElement | null>).current =
          node
      }
    },
    [inputRef],
  )

  const displayValue =
    type === 'number-formatted' && !focused
      ? formatThousands(value, locale)
      : value

  useLayoutEffect(() => {
    if (
      type === 'number-formatted' &&
      focused &&
      selectAllPendingRef.current &&
      internalInputRef.current &&
      !/\D/.test(displayValue)
    ) {
      selectAllPendingRef.current = false
      internalInputRef.current.select()
    }
  }, [type, focused, displayValue])

  return (
    <div data-slot="field" className={cn('flex flex-col gap-1', className)}>
      <Label htmlFor={fieldId}>{label}</Label>

      {type === 'textarea' ? (
        <Textarea
          id={fieldId}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={maxLength}
          rows={rows}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
        />
      ) : (
        <div className={cn('flex items-center gap-2', !inline && 'w-full')}>
          <div
            className={cn(
              'relative flex items-center',
              compact ? 'w-24' : 'w-full',
            )}
          >
            <Input
              ref={setInputRefs}
              id={fieldId}
              type={
                type === 'password'
                  ? passwordVisible
                    ? 'text'
                    : 'password'
                  : type === 'number-formatted'
                    ? 'text'
                    : type
              }
              inputMode={type === 'number-formatted' ? 'numeric' : undefined}
              value={displayValue}
              placeholder={placeholder}
              disabled={disabled}
              autoFocus={autoFocus}
              autoComplete={autoComplete}
              maxLength={maxLength}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy}
              className={cn(
                type === 'number-formatted' &&
                  (compact
                    ? 'text-left tabular-nums'
                    : 'text-right tabular-nums'),
                type === 'password' && showPasswordLabel && 'pr-24',
              )}
              onMouseDown={(event) => {
                if (
                  type === 'number-formatted' &&
                  document.activeElement !== event.currentTarget
                ) {
                  suppressNextMouseUpRef.current = true
                }
              }}
              onMouseUp={(event) => {
                if (suppressNextMouseUpRef.current) {
                  suppressNextMouseUpRef.current = false
                  event.preventDefault()
                }
              }}
              onFocus={() => {
                setFocused(true)
                if (type === 'number-formatted') {
                  selectAllPendingRef.current = true
                  const digits = value.replace(/\D+/g, '')
                  if (digits !== value) {
                    onChange(digits)
                  }
                }
              }}
              onChange={(event) => {
                if (type === 'number-formatted') {
                  selectAllPendingRef.current = false
                  onChange(event.target.value.replace(/\D+/g, ''))
                } else {
                  onChange(event.target.value)
                }
              }}
              onBlur={() => {
                selectAllPendingRef.current = false
                suppressNextMouseUpRef.current = false
                setFocused(false)
                onBlur?.()
              }}
              onKeyDown={onKeyDown}
            />
            {type === 'password' && showPasswordLabel && hidePasswordLabel ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPasswordVisible((prev) => !prev)}
                className="absolute right-1"
              >
                {passwordVisible ? hidePasswordLabel : showPasswordLabel}
              </Button>
            ) : null}
          </div>
          {inline}
        </div>
      )}

      {error ? (
        <p id={errorId} className="text-sm font-bold text-bad-ink">
          {error}
        </p>
      ) : null}
      {help ? (
        <p id={helpId} className="text-sm text-ink-quiet">
          {help}
        </p>
      ) : null}
    </div>
  )
}
