import { cn } from '@/lib/cn'
import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function InlineTextInput({
  value,
  onChange,
  ariaLabel,
  placeholder,
  inputMode,
  align = 'left',
  width = 'sm',
}: {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  placeholder?: string
  inputMode?: 'text' | 'numeric'
  align?: 'left' | 'right'
  width?: 'xs' | 'sm' | 'md'
}) {
  return (
    <input
      type="text"
      inputMode={inputMode}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-control-sm rounded-md border border-control bg-surface px-2 text-ink outline-none focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring max-sm:min-h-11 max-sm:text-base',
        width === 'xs' ? 'w-14' : width === 'sm' ? 'w-20' : 'w-24',
        align === 'right' && 'text-right tabular-nums',
      )}
    />
  )
}

export function InlineSelect({
  value,
  onChange,
  ariaLabel,
  options,
  className,
}: {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  options: readonly { value: string; label: string }[]
  className?: string
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-control-sm rounded-md border border-control bg-surface px-2 text-ink outline-none focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring max-sm:min-h-11 max-sm:text-base',
        className,
      )}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  )
}

export function RemoveRowButton({
  ariaLabel,
  onClick,
}: {
  ariaLabel: string
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="max-sm:min-h-11 max-sm:min-w-11"
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <XIcon />
    </Button>
  )
}
