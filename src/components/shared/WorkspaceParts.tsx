import {
  forwardRef,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type * as React from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Barcode,
  BedDouble,
  CalendarClock,
  Check,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  FileText,
  History,
  Minus,
  MoreHorizontal,
  Package,
  Plus,
  Printer,
  ReceiptText,
  ScanLine,
  Search,
  Smartphone,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { useResultPicker } from '@/components/shared/useResultPicker'
import { cn } from '@/lib/cn'
import { isFullTime, timeTextFrom } from '@/lib/timeText'
import { formatThousands } from '@/lib/format'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type SharedIconName =
  | 'check'
  | 'clock'
  | 'printer'
  | 'history'
  | 'calendar'
  | 'alert-circle'
  | 'alert-triangle'
  | 'banknote'
  | 'smartphone'
  | 'chevron-right'
  | 'more'
  | 'plus'
  | 'minus'
  | 'search'
  | 'x'
  | 'users'
  | 'receipt'
  | 'bed'
  | 'package'
  | 'barcode'
  | 'file'
  | 'count'
  | 'scan'
  | 'upload'
  | 'download'
  | 'arrow-left'
  | 'arrow-right'

export function SharedIcon({
  name,
  tone,
  className,
}: {
  name: SharedIconName
  tone?: ToneTextVariant
  className?: string
}) {
  const cls = cn('h-4 w-4 shrink-0', tone && TONE_TEXT[tone], className)
  switch (name) {
    case 'check':
      return <Check className={cls} aria-hidden />
    case 'clock':
      return <Clock className={cls} aria-hidden />
    case 'printer':
      return <Printer className={cls} aria-hidden />
    case 'history':
      return <History className={cls} aria-hidden />
    case 'calendar':
      return <CalendarClock className={cls} aria-hidden />
    case 'alert-circle':
      return <AlertCircle className={cls} aria-hidden />
    case 'alert-triangle':
      return <AlertTriangle className={cls} aria-hidden />
    case 'banknote':
      return <Banknote className={cls} aria-hidden />
    case 'smartphone':
      return <Smartphone className={cls} aria-hidden />
    case 'chevron-right':
      return <ChevronRight className={cls} aria-hidden />
    case 'more':
      return <MoreHorizontal className={cls} aria-hidden />
    case 'plus':
      return <Plus className={cls} aria-hidden />
    case 'minus':
      return <Minus className={cls} aria-hidden />
    case 'search':
      return <Search className={cls} aria-hidden />
    case 'receipt':
      return <ReceiptText className={cls} aria-hidden />
    case 'bed':
      return <BedDouble className={cls} aria-hidden />
    case 'package':
      return <Package className={cls} aria-hidden />
    case 'barcode':
      return <Barcode className={cls} aria-hidden />
    case 'file':
      return <FileText className={cls} aria-hidden />
    case 'count':
      return <ClipboardList className={cls} aria-hidden />
    case 'scan':
      return <ScanLine className={cls} aria-hidden />
    case 'upload':
      return <Upload className={cls} aria-hidden />
    case 'download':
      return <Download className={cls} aria-hidden />
    case 'arrow-left':
      return <ArrowLeft className={cls} aria-hidden />
    case 'arrow-right':
      return <ArrowRight className={cls} aria-hidden />
    case 'users':
      return <Users className={cls} aria-hidden />
    case 'x':
      return <X className={cls} aria-hidden />
  }
}

export function PanelTitle({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <h2 className={cn('min-w-0 text-lg font-bold text-ink', className)}>
      {children}
    </h2>
  )
}

export function RecordTitle({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <h3 className={cn('text-2xl font-bold text-ink', className)}>{children}</h3>
  )
}

export function SubHeading({
  children,
  size = 'item',
  className,
}: {
  children: React.ReactNode
  /** 'section' heads a column or the place of a patient. */
  size?: 'item' | 'section'
  className?: string
}) {
  return (
    <h4
      className={cn(
        'font-bold text-ink',
        size === 'section' ? 'text-lg' : 'text-item',
        className,
      )}
    >
      {children}
    </h4>
  )
}

/** Thin line between two parts of a pop-up or panel. */
export function WsRule() {
  return <hr className="border-line" />
}

/** Arrow at the end of a row that opens something. */
export function RowArrow() {
  return <SharedIcon name="chevron-right" tone="quiet" className="inline" />
}

export type ToneTextVariant =
  'ink' | 'quiet' | 'main' | 'ok' | 'warn' | 'debt' | 'bad' | 'danger'

const TONE_TEXT: Record<ToneTextVariant, string> = {
  ink: 'text-ink',
  quiet: 'text-ink-quiet',
  main: 'text-main-dark',
  ok: 'text-ok-area-ink',
  warn: 'text-warn-ink',
  debt: 'text-debt-ink',
  bad: 'text-bad-ink',
  danger: 'text-danger',
}

export function WsText({
  size = 'table',
  weight = 'normal',
  tone = 'ink',
  numeric = false,
  truncate = false,
  strike = false,
  center = false,
  children,
  className,
}: {
  size?: 'label' | 'table' | 'item' | 'section' | 'sum' | 'cash' | 'amount'
  weight?: 'normal' | 'medium' | 'semibold' | 'bold'
  tone?: ToneTextVariant
  numeric?: boolean
  truncate?: boolean
  strike?: boolean
  center?: boolean
  children: React.ReactNode
  className?: string
}) {
  const sizeCls = {
    label: 'text-label',
    table: 'text-table',
    item: 'text-item',
    section: 'text-lg',
    sum: 'text-dialog',
    cash: 'text-cash',
    amount: 'text-amount',
  }[size]
  const weightCls = {
    normal: 'font-normal',
    medium: 'font-medium',
    semibold: 'font-semibold',
    bold: 'font-bold',
  }[weight]
  return (
    <span
      className={cn(
        sizeCls,
        weightCls,
        TONE_TEXT[tone],
        numeric && 'tabular-nums',
        truncate && 'truncate',
        strike && 'line-through opacity-50',
        center && 'text-center',
        className,
      )}
    >
      {children}
    </span>
  )
}

export function ActionLink({
  children,
  onClick,
  tone = 'main',
  trailingChevron = false,
  size = 'table',
  className,
}: {
  children: React.ReactNode
  onClick: () => void
  tone?: 'main' | 'danger' | 'quiet'
  trailingChevron?: boolean
  size?: 'label' | 'table'
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-0.5 font-semibold outline-none hover:underline focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        size === 'label' ? 'text-label' : 'text-table',
        tone === 'main'
          ? 'text-main-dark'
          : tone === 'danger'
            ? 'text-danger'
            : 'text-ink-quiet hover:text-ink',
        className,
      )}
    >
      <span>{children}</span>
      {trailingChevron ? (
        <ChevronRight className="h-4 w-4" aria-hidden />
      ) : null}
    </button>
  )
}

export function IconCircleBadge({
  tone = 'ok',
  icon,
  large = false,
}: {
  tone?: 'ok' | 'warn' | 'main' | 'bad'
  icon: SharedIconName
  /** Beside the result of a whole step. */
  large?: boolean
}) {
  const cls = {
    ok: 'bg-ok-bg text-ok-area-ink',
    warn: 'bg-warn-bg text-warn-ink',
    main: 'bg-main-chosen-bg text-main-dark',
    bad: 'bg-bad-bg text-bad-ink',
  }[tone]
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full',
        large ? 'h-10 w-10' : 'mt-0.5 h-6 w-6',
        cls,
      )}
    >
      <SharedIcon name={icon} className={large ? 'h-5 w-5' : 'h-3.5 w-3.5'} />
    </span>
  )
}

/** Icon in a small soft square, before the name of a payment method. */
export function IconTile({ name }: { name: SharedIconName }) {
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-line-soft"
    >
      <SharedIcon name={name} tone="main" />
    </span>
  )
}

export interface UnderlineTabOption<T extends string = string> {
  value: T
  label: string
  badge?: number
}

export function UnderlineTabs<T extends string = string>({
  ariaLabel,
  value,
  options,
  onChange,
  page = false,
  className,
}: {
  ariaLabel: string
  value: T
  options: readonly UnderlineTabOption<T>[]
  onChange: (value: T) => void
  /** The tabs of a whole page: a little larger, with room beside the words. */
  page?: boolean
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'flex shrink-0 items-center gap-7 border-b border-line px-1 overflow-x-auto',
        page && 'gap-5 px-0',
        className,
      )}
    >
      {options.map((opt) => {
        const selected = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex min-h-9 shrink-0 items-center gap-2.5 border-b-3 pb-2 text-table whitespace-nowrap outline-none focus-visible:outline-3 focus-visible:outline-focus',
              selected
                ? 'border-main font-semibold text-main-dark'
                : 'border-transparent font-medium text-ink-quiet hover:text-ink',
              page && 'px-1.5 text-item font-semibold',
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.badge === 'number' && opt.badge > 0 ? (
              <span
                className={cn(
                  'inline-flex h-6 min-w-6 items-center justify-center rounded-label bg-main-chosen-bg px-1.5 text-label font-bold text-main-dark tabular-nums',
                )}
              >
                {opt.badge > 99 ? '99+' : opt.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** Quiet line of text that opens a choice, such as the order of a list. */
export function WsPlainSelect<T extends string = string>({
  ariaLabel,
  value,
  options,
  boxed = false,
  compact = false,
  inRow = false,
  flat = false,
  row = false,
  placeholder,
  invalid = false,
  shown,
  onChange,
}: {
  ariaLabel: string
  value: T
  /** Shorter words for the chosen line while the list is closed. */
  shown?: string
  options: readonly { value: T; label: string; disabled?: boolean }[]
  /** A field of a form instead of a quiet line. */
  boxed?: boolean
  /** The box is lower, for a row of a table. */
  compact?: boolean
  /** Beside a name in a table, only as wide as its words. */
  inRow?: boolean
  /** Height of the flat fields in the pop-ups of the store. */
  flat?: boolean
  /** A field in a row of a table with fields. */
  row?: boolean
  /** Shown while nothing is chosen; the value is empty then. */
  placeholder?: string
  invalid?: boolean
  onChange: (value: T) => void
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger
        aria-label={ariaLabel}
        size="sm"
        className={
          boxed || flat || row
            ? cn(
                'w-full min-w-0 border-field-edge bg-surface px-3 font-normal text-ink [&>span]:truncate',
                row
                  ? 'min-h-control-sm px-2.5 text-item max-xl:gap-1 max-xl:px-2'
                  : flat
                    ? 'min-h-control text-item'
                    : compact
                      ? 'min-h-10 text-table'
                      : 'min-h-11 text-item',
                invalid && 'border-danger',
              )
            : cn(
                'border-transparent bg-transparent px-1 text-table text-ink-quiet',
                inRow && 'min-h-7 w-auto gap-1 border-line px-2',
              )
        }
      >
        <SelectValue placeholder={placeholder}>{shown}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export interface InlineSearchResult {
  key: string
  label: string
  meta?: string
  trailing?: string
}

export const WsSearchInput = forwardRef<
  HTMLInputElement,
  {
    value: string
    placeholder: string
    ariaLabel: string
    clearLabel?: string
    onChange: (value: string) => void
    onClear?: () => void
    onEnter?: () => void
    onEscape?: () => void
    results?: readonly InlineSearchResult[]
    emptyText?: string
    onSelectResult?: (key: string) => void
    /** What the results were searched with: Enter waits until they fit. */
    resultsQuery?: string
    /** 'large' is the first thing to use in a pop-up. */
    size?: 'compact' | 'normal' | 'large' | 'card' | 'field'
    disabled?: boolean
    active?: boolean
    autoFocus?: boolean
    className?: string
  }
>(function WsSearchInput(
  {
    value,
    placeholder,
    ariaLabel,
    clearLabel = 'Clear',
    onChange,
    onClear,
    onEnter,
    onEscape,
    results,
    emptyText,
    onSelectResult,
    resultsQuery,
    size = 'normal',
    disabled = false,
    active = false,
    autoFocus = false,
    className,
  },
  ref,
) {
  const [focused, setFocused] = useState(false)
  const hasDropdown =
    focused &&
    value.trim().length > 0 &&
    Array.isArray(results) &&
    Boolean(onSelectResult)
  const picker = useResultPicker({
    query: value,
    resultsQuery,
    count: results ? results.length : onEnter ? 1 : 0,
    onTake: (index) => {
      if (results) onSelectResult?.(results[index]!.key)
      else onEnter?.()
    },
  })

  return (
    <div className={cn('relative flex items-center', className)}>
      <Search
        aria-hidden
        className={cn(
          'pointer-events-none absolute',
          size === 'compact'
            ? 'left-2.5 h-3.5 w-3.5 text-ink-quiet'
            : size === 'large'
              ? 'right-3.5 h-4 w-4 text-main'
              : 'left-3.5 h-4 w-4 text-ink-quiet',
          ((size === 'large' && value) || size === 'field') && 'hidden',
        )}
      />
      <input
        ref={ref}
        type="text"
        role={results ? 'combobox' : undefined}
        aria-expanded={results ? hasDropdown : undefined}
        aria-controls={results ? picker.listId : undefined}
        aria-activedescendant={
          hasDropdown && results!.length > 0
            ? picker.optionId(picker.index)
            : undefined
        }
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 160)}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (onEscape) {
              e.preventDefault()
              e.stopPropagation()
              onEscape()
            } else if (value) {
              e.preventDefault()
              e.stopPropagation()
              onChange('')
            }
          } else {
            picker.handleKey(e)
          }
        }}
        className={cn(
          'w-full rounded-md border bg-surface text-table text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring disabled:bg-page',
          size === 'compact'
            ? 'h-control-sm pr-7 pl-8'
            : size === 'large'
              ? 'h-control-lg pr-10 pl-3'
              : size === 'card'
                ? 'h-control pr-8 pl-9.5 text-item'
                : size === 'field'
                  ? 'h-control px-3 text-item'
                  : 'h-search pr-8 pl-10',
          active || value.trim().length > 0
            ? 'border-main'
            : 'border-field-edge',
        )}
      />
      {value.length > 0 && onClear ? (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={onClear}
          className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-sm text-ink-quiet hover:bg-page hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
      {hasDropdown ? (
        <div
          id={picker.listId}
          role="listbox"
          className={cn(
            'absolute top-full right-0 z-20 mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-surface shadow-lg',
            size === 'compact' ? 'w-72' : 'w-full',
          )}
        >
          {results!.length === 0 ? (
            <div className="px-3 py-2 text-table text-ink-quiet">
              {emptyText}
            </div>
          ) : (
            results!.map((r, at) => (
              <button
                key={r.key}
                id={picker.optionId(at)}
                type="button"
                role="option"
                aria-selected={at === picker.index}
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault()
                  onSelectResult?.(r.key)
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 border-b border-line-soft px-3 py-2 text-left text-table hover:bg-page last:border-b-0',
                  at === picker.index && 'bg-main-chosen-bg',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-ink">
                    {r.label}
                  </div>
                  {r.meta ? (
                    <div className="text-label text-ink-quiet">{r.meta}</div>
                  ) : null}
                </div>
                {r.trailing ? (
                  <span className="shrink-0 font-semibold text-ink tabular-nums">
                    {r.trailing}
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
})

export const WsMoneyInput = forwardRef<
  HTMLInputElement,
  {
    value: string
    suffix?: string
    placeholder?: string
    ariaLabel?: string
    size?: 'cash' | 'item'
    autoFocus?: boolean
    /** Language of the thousands separator, the page's own when left out. */
    locale?: string
    onChange: (digitsOnly: string) => void
    onEnter?: () => void
    className?: string
  }
>(function WsMoneyInput(
  {
    value,
    suffix,
    locale = document.documentElement.lang || 'en',
    placeholder = '0',
    ariaLabel,
    size = 'cash',
    autoFocus = false,
    onChange,
    onEnter,
    className,
  },
  ref,
) {
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => inputRef.current!, [])
  /** True from the first digit typed since the field got the focus. */
  const typedRef = useRef(false)
  // The separators leave the field on focus, and a balance can still move while
  // nobody has typed. Both drop the selection, so the amount is marked after the
  // new text is in: typing always replaces it.
  useLayoutEffect(() => {
    if (focused && !typedRef.current) inputRef.current?.select()
  }, [focused, value])
  return (
    <div className={cn('relative flex items-center', className)}>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        value={focused ? value : formatThousands(value, locale)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={() => {
          typedRef.current = false
          setFocused(true)
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          typedRef.current = true
          onChange(e.target.value.replace(/[^\d]/g, ''))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (e.repeat) {
              e.preventDefault()
              return
            }
            if (onEnter) {
              e.preventDefault()
              onEnter()
            }
          }
        }}
        className={cn(
          'w-full rounded-md border border-main bg-surface px-3.5 font-bold text-ink tabular-nums outline-none focus:ring-2 focus:ring-field-ring',
          suffix ? 'pr-14' : 'pr-3',
          size === 'cash' ? 'h-cash text-cash' : 'h-control-lg text-item',
        )}
      />
      {suffix ? (
        <span className="pointer-events-none absolute right-3.5 text-table font-medium text-ink-quiet">
          {suffix}
        </span>
      ) : null}
    </div>
  )
})

export interface WsTextInputProps {
  /** 'right' for a figure under a column of figures. */
  align?: 'right'
  value: string
  type?: 'text' | 'tel' | 'date' | 'time'
  /** Digits only, with the number keys on a phone. */
  digitsOnly?: boolean
  id?: string
  placeholder?: string
  maxLength?: number
  ariaLabel?: string
  /** Text under the field that explains it or says what is wrong. */
  describedBy?: string
  required?: boolean
  invalid?: boolean
  focusedBorder?: boolean
  /** Height of the flat fields in the pop-ups of the store. */
  flat?: boolean
  /** A field in a row of a table with fields. */
  row?: boolean
  /** Digits with separators while nobody types in the field. */
  grouped?: boolean
  autoFocus?: boolean
  inputRef?: React.Ref<HTMLInputElement>
  onChange: (value: string) => void
  className?: string
}

/**
 * Time as 24 hours on every computer: a browser's own time field follows
 * Windows and may show AM and PM. Reports an empty value until it is complete.
 */
function useTimeText(value: string, onChange: (value: string) => void) {
  const [typed, setTyped] = useState<string | null>(null)
  return {
    value: typed ?? value,
    onBlur: () => setTyped(null),
    onChange: (raw: string) => {
      const text = timeTextFrom(raw)
      setTyped(text)
      onChange(isFullTime(text) ? text : '')
    },
  }
}

export function WsTextInput({
  value,
  type = 'text',
  digitsOnly = false,
  id,
  placeholder,
  maxLength,
  ariaLabel,
  describedBy,
  required,
  invalid = false,
  focusedBorder = false,
  flat = false,
  row = false,
  grouped = false,
  align,
  autoFocus = false,
  inputRef,
  onChange,
  className,
}: WsTextInputProps) {
  const [focused, setFocused] = useState(false)
  const time = useTimeText(value, onChange)
  const isTime = type === 'time'
  return (
    <input
      ref={inputRef}
      id={id}
      type={isTime ? 'text' : type}
      inputMode={digitsOnly || isTime ? 'numeric' : undefined}
      value={
        isTime
          ? time.value
          : grouped && !focused
            ? formatThousands(value, document.documentElement.lang || 'en')
            : value
      }
      maxLength={isTime ? 5 : maxLength}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-required={required || undefined}
      aria-invalid={invalid || undefined}
      autoFocus={autoFocus}
      placeholder={isTime ? '00:00' : placeholder}
      onFocus={(e) => {
        if (grouped) setFocused(true)
        if (row) e.currentTarget.select()
      }}
      onBlur={() => {
        if (isTime) time.onBlur()
        if (grouped) setFocused(false)
      }}
      onChange={(e) => {
        const text = e.target.value
        if (isTime) time.onChange(text)
        else onChange(digitsOnly ? text.replace(/\D+/g, '') : text)
      }}
      className={cn(
        'h-11 w-full min-w-0 rounded-md border bg-surface px-3 text-item text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring',
        flat && 'h-control',
        row && 'h-control-sm px-2.5',
        focusedBorder ? 'border-main' : 'border-field-edge',
        align === 'right' && 'text-right tabular-nums',
        invalid &&
          'border-danger focus:border-danger focus:ring-field-ring-bad',
        className,
      )}
    />
  )
}

function WsFieldNote({
  id,
  error,
  help,
}: {
  id: string
  error?: string
  help?: string
}) {
  if (error) {
    return (
      <p id={id} className="text-label font-bold text-bad-ink">
        {error}
      </p>
    )
  }
  return help ? (
    <p id={id} className="text-label text-ink-quiet">
      {help}
    </p>
  ) : null
}

/** Field of an approved pop-up: small bold label, star when it must be filled. */
export function WsField({
  label,
  error,
  help,
  children,
  className,
  ...input
}: Omit<
  WsTextInputProps,
  'id' | 'ariaLabel' | 'describedBy' | 'invalid' | 'className'
> & {
  label: string
  error?: string
  help?: string
  /** A choice that stands beside the field, such as Years or Months. */
  children?: React.ReactNode
  className?: string
}) {
  const id = useId()
  const noteId = `${id}-note`
  const field = (
    <WsTextInput
      {...input}
      id={id}
      invalid={Boolean(error)}
      describedBy={error || help ? noteId : undefined}
      className={children ? 'w-24 shrink-0' : undefined}
    />
  )
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <div
        className={cn(
          'flex gap-1 text-table font-semibold',
          input.flat ? 'text-ink-quiet' : 'text-ink',
        )}
      >
        <label htmlFor={id}>{label}</label>
        {input.required ? <span aria-hidden>*</span> : null}
      </div>
      {children ? (
        <div className="flex items-center gap-3">
          {field}
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      ) : (
        field
      )}
      <WsFieldNote id={noteId} error={error} help={help} />
    </div>
  )
}

/** Same label and note as WsField, around a choice instead of an input. */
export function WsFieldBox({
  label,
  required = false,
  error,
  help,
  flat = false,
  children,
  className,
}: {
  label: string
  required?: boolean
  flat?: boolean
  error?: string
  help?: string
  children: React.ReactNode
  className?: string
}) {
  const id = useId()
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span
        className={cn(
          'text-table font-semibold',
          flat ? 'text-ink-quiet' : 'text-ink',
        )}
      >
        {label}
        {required ? <span aria-hidden> *</span> : null}
      </span>
      {children}
      <WsFieldNote id={id} error={error} help={help} />
    </div>
  )
}

/** One line of a summary: what it is at the left, the figure at the right. */
export function WsSummaryRow({
  label,
  value,
  tone = 'ink',
  strong = false,
}: {
  label: React.ReactNode
  value: React.ReactNode
  tone?: ToneTextVariant
  strong?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span
        className={cn(
          'text-item',
          strong ? 'font-bold text-ink' : 'text-ink-quiet',
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          'text-right text-item font-bold tabular-nums',
          TONE_TEXT[tone],
        )}
      >
        {value}
      </span>
    </div>
  )
}

export function WsTextarea({
  value,
  placeholder,
  maxLength,
  rows = 3,
  counter = false,
  ariaLabel,
  onChange,
  className,
}: {
  value: string
  placeholder?: string
  maxLength?: number
  rows?: number
  /** Shows how many letters are used, such as "111 / 500". */
  counter?: boolean
  ariaLabel?: string
  onChange: (value: string) => void
  className?: string
}) {
  const field = (
    <textarea
      value={value}
      maxLength={maxLength}
      rows={rows}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'w-full rounded-md border border-field-edge bg-surface px-3 py-2 text-table text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring',
        counter && 'resize-none px-4 pt-3 pb-8 text-item',
        className,
      )}
    />
  )
  if (!counter || !maxLength) return field
  return (
    <div className="relative flex">
      {field}
      <span className="pointer-events-none absolute right-4 bottom-2 text-label text-ink-quiet tabular-nums">
        {value.length} / {maxLength}
      </span>
    </div>
  )
}

export function WsFieldLabel({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <span className={cn('text-table font-semibold text-ink', className)}>
      {children}
    </span>
  )
}

export function WsIconButton({
  icon,
  ariaLabel,
  onClick,
  bordered = true,
  size = 'sm',
  danger = false,
  className,
}: {
  icon: SharedIconName
  ariaLabel: string
  onClick: () => void
  bordered?: boolean
  size?: 'xs' | 'sm'
  danger?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        size === 'xs' ? 'h-6 w-6 rounded-sm' : 'h-control-sm w-control-sm',
        bordered
          ? 'border border-line bg-surface text-ink hover:bg-page'
          : danger
            ? 'text-ink-quiet hover:bg-page hover:text-danger'
            : 'text-ink-quiet hover:bg-page hover:text-ink',
        className,
      )}
    >
      <SharedIcon
        name={icon}
        className={size === 'xs' ? 'h-3.5 w-3.5' : undefined}
      />
    </button>
  )
}

export interface WsMenuOption {
  label: string
  onSelect: () => void
  danger?: boolean
}

export function WsMoreMenu({
  ariaLabel,
  items,
  bordered = true,
  revealOnRowHover = false,
}: {
  ariaLabel: string
  items: readonly WsMenuOption[]
  bordered?: boolean
  revealOnRowHover?: boolean
}) {
  if (items.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            'flex shrink-0 items-center justify-center outline-none focus-visible:outline-3 focus-visible:outline-focus',
            bordered
              ? 'h-control-sm w-control-sm rounded-md border border-line bg-surface text-ink hover:bg-page'
              : 'h-6 w-6 rounded-sm text-ink-quiet hover:bg-page hover:text-ink',
            revealOnRowHover &&
              'opacity-100 transition-opacity focus:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
          )}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            onSelect={item.onSelect}
            className={item.danger ? 'text-danger' : undefined}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const QTY_BUTTON =
  'flex h-full items-center justify-center text-main-dark outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:-outline-offset-2'

/** Minus, the number to type over, plus: one box inside a table row. */
export function WsInlineQty({
  value,
  label,
  decreaseLabel,
  increaseLabel,
  min = 1,
  max,
  wide = false,
  onChange,
}: {
  value: number
  label: string
  decreaseLabel: string
  increaseLabel: string
  min?: number
  max?: number
  /** Larger box for the pharmacy, where the count is the work. */
  wide?: boolean
  onChange: (next: number) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <span
      className={cn(
        'inline-grid shrink-0 overflow-hidden rounded-md border bg-surface align-middle',
        wide
          ? 'h-11 w-qty-w grid-cols-qty md:h-qty-wide border-control/60 sm:w-qty-wide-w sm:grid-cols-qty-wide'
          : 'h-qty w-qty-w grid-cols-qty border-line',
      )}
    >
      <button
        type="button"
        aria-label={decreaseLabel}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        className={cn(QTY_BUTTON, 'disabled:text-disabled-ink')}
      >
        <Minus className="h-3 w-3" strokeWidth={3} aria-hidden />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        maxLength={wide ? 6 : 4}
        value={typed ?? String(value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '')
          setTyped(digits)
          if (digits && Number(digits) >= min) {
            onChange(Math.min(Number(digits), max ?? Infinity))
          }
        }}
        onBlur={() => setTyped(null)}
        className="w-full min-w-0 border-x border-line bg-transparent text-center text-table font-bold text-ink tabular-nums outline-none focus:bg-main-chosen-bg"
      />
      <button
        type="button"
        aria-label={increaseLabel}
        disabled={max !== undefined && value >= max}
        onClick={() => onChange(value + 1)}
        className={cn(QTY_BUTTON, 'disabled:text-disabled-ink')}
      >
        <Plus className="h-3 w-3" strokeWidth={3} aria-hidden />
      </button>
    </span>
  )
}

export interface WsTableColumn {
  key: string
  label: string
  align?: 'left' | 'center' | 'right'
  /** Part of the width that is kept free; the others share the rest. */
  share?: 'cross' | 'eighth' | 'sixth' | 'fifth' | 'quarter'
  /** Room before a left column that follows a right one. */
  inset?: boolean
  /** A little room, where the columns stand closer. */
  gap?: boolean
}

const COLUMN_SHARE = {
  cross: 'w-9',
  eighth: 'w-1/8',
  sixth: 'w-1/6',
  fifth: 'w-1/5',
  quarter: 'w-1/4',
}

export function WsTable({
  columns,
  children,
  variant = 'bill',
  className,
}: {
  columns: readonly WsTableColumn[]
  children: React.ReactNode
  /** 'bill' has a tinted head; 'list' is the plain head of a long list. */
  variant?: 'bill' | 'list'
  className?: string
}) {
  const list = variant === 'list'
  return (
    <div className={cn(!list && 'shrink-0 overflow-x-auto', className)}>
      <table className="w-full border-collapse">
        <thead className={list ? 'sticky top-0 z-10 bg-surface' : undefined}>
          <tr
            className={cn(
              'text-label font-semibold text-ink-quiet',
              list ? 'border-b border-line' : 'bg-page',
            )}
          >
            {columns.map((col, idx) => (
              <th
                key={col.key}
                className={cn(
                  'px-1 md:px-2 md:whitespace-nowrap',
                  list ? 'py-3' : 'py-2',
                  col.share && COLUMN_SHARE[col.share],
                  col.inset && 'pl-16 md:pl-16',
                  col.gap && 'pl-2 xl:pl-8',
                  idx === 0 && 'rounded-l-sm pl-2.5 md:pl-2.5',
                  idx === columns.length - 1 && 'rounded-r-sm pr-2.5 md:pr-2.5',
                  col.align === 'right'
                    ? 'text-right'
                    : col.align === 'center'
                      ? 'text-center'
                      : 'text-left',
                )}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function WsTableRow({
  children,
  cancelled = false,
  tall = false,
  roomy = false,
  controls = false,
  work = false,
  quiet = false,
  striped = false,
  total = false,
  fresh = false,
  selected = false,
  highlighted = false,
  onClick,
  className,
}: {
  children: React.ReactNode
  cancelled?: boolean
  /** Height of a patient row. */
  tall?: boolean
  striped?: boolean
  /** Last row that adds the others up. */
  total?: boolean
  /** Just added, so it stands out until it is done. */
  fresh?: boolean
  selected?: boolean
  /** Two lines with room around them, as in the record of a patient. */
  roomy?: boolean
  /** Holds a quantity box, so the cells give it their room. */
  controls?: boolean
  /** Two lines per cell with a box to type in, as in the drugs to give. */
  work?: boolean
  /** Already saved, shown before the rows that can still change. */
  quiet?: boolean
  /** Lights up for a moment after a change from another computer. */
  highlighted?: boolean
  /** Press anywhere on the row; the first cell holds the button for the keyboard. */
  onClick?: () => void
  className?: string
}) {
  return (
    <tr
      onClick={onClick}
      data-selected={selected || undefined}
      className={cn(
        'group h-row-bill border-b border-line',
        cancelled && 'opacity-50 line-through',
        tall && 'h-row-patient',
        roomy && '[&>td]:py-4',
        controls && '[&>td]:py-1',
        work && 'h-row-work [&>td]:pt-4 [&>td]:pb-2.5 [&>td]:align-top',
        quiet && 'bg-page text-ink-quiet',
        total && 'border-main-chosen-line bg-main-area-bg',
        fresh && 'border-main-chosen-line bg-main-area-bg',
        onClick && 'cursor-pointer',
        selected
          ? 'bg-main-chosen-bg shadow-row-bar'
          : cn(striped && 'even:bg-stripe', onClick && 'hover:bg-page'),
        highlighted && 'animate-glow',
        className,
      )}
    >
      {children}
    </tr>
  )
}

/** Button in the first cell of a row that opens it, for keyboard and readers. */
export function WsRowButton({
  children,
  onClick,
  current = false,
}: {
  children: React.ReactNode
  onClick: () => void
  current?: boolean
}) {
  return (
    <button
      type="button"
      aria-current={current || undefined}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="max-w-full rounded-sm text-left outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
    >
      {children}
    </button>
  )
}

export function WsTableCell({
  children,
  align = 'left',
  first = false,
  last = false,
  inset = false,
  gap = false,
  control = false,
  className,
}: {
  children: React.ReactNode
  align?: 'left' | 'center' | 'right'
  first?: boolean
  last?: boolean
  inset?: boolean
  gap?: boolean
  /** Holds a box: it stands level with the text in the cells beside it. */
  control?: boolean
  className?: string
}) {
  return (
    <td
      className={cn(
        'px-1 py-2.5 text-table text-ink md:px-2',
        first && 'pl-2.5 md:pl-2.5',
        last && 'pr-2.5 md:pr-2.5',
        inset && 'pl-16 md:pl-16',
        gap && 'pl-2 xl:pl-8',
        control && 'pt-2!',
        align === 'right'
          ? 'text-right'
          : align === 'center'
            ? 'text-center'
            : 'text-left',
        className,
      )}
    >
      {children}
    </td>
  )
}

export function WsButtonSurface({
  children,
  onClick,
  pressed,
  className,
}: {
  children: React.ReactNode
  onClick: () => void
  /** Set when the row is one of several to choose from. */
  pressed?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-2 px-2 py-2 text-left outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:-outline-offset-2',
        pressed
          ? 'rounded-md border border-main-chosen-line bg-main-chosen-bg'
          : 'hover:bg-page',
        className,
      )}
    >
      {children}
    </button>
  )
}

/** Quiet picture, one line and what to do next, where a list has nothing. */
export function WsEmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: SharedIconName
  title: React.ReactNode
  body?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
      <SharedIcon name={icon} className="mb-2 h-7 w-7 text-ink-quiet" />
      <p className="text-item font-bold text-ink">{title}</p>
      {body ? <p className="text-table text-ink-quiet">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

/** Small quiet label with its value underneath. */
export function WsFact({
  label,
  value,
  missing = false,
}: {
  label: string
  value: React.ReactNode
  /** The value only says that nothing is known. */
  missing?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-table text-ink-quiet">{label}</span>
      <span
        className={cn(
          'text-item break-words',
          missing ? 'text-ink-quiet' : 'text-ink',
        )}
      >
        {value}
      </span>
    </div>
  )
}

export function WsEmptyBox({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'rounded-md border border-line-soft bg-page px-4 py-6 text-center text-table text-ink-quiet',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function WsDividerList({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('divide-y divide-line-soft', className)}>{children}</div>
  )
}

export function WsMiniToggle<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="inline-flex rounded-md border border-line bg-line-soft p-0.5 text-label">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            'rounded-sm px-2 py-0.5 font-medium',
            value === opt.value
              ? 'bg-surface font-semibold text-ink'
              : 'text-ink-quiet hover:text-ink',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

export function WsQuickChip({
  label,
  disabled = false,
  onClick,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-7.5 shrink-0 items-center rounded-full border border-line bg-surface px-3.5 text-table font-bold text-main-dark transition-colors duration-[var(--time-press)] outline-none hover:border-main hover:bg-main-chosen-bg focus-visible:outline-3 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50"
    >
      {label}
    </button>
  )
}

/** Filter over a list: its name and how many it holds. */
export function WsFilterChip({
  label,
  count,
  selected,
  onClick,
}: {
  label: string
  count: number
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-6 rounded-md border pr-2 pl-2.5 text-table whitespace-nowrap outline-none transition-colors duration-[var(--time-press)] focus-visible:outline-3 focus-visible:outline-focus',
        selected
          ? 'border-main-chosen-line bg-main-chosen-bg font-bold text-main-dark'
          : 'border-line bg-surface text-ink-quiet hover:bg-page hover:text-ink',
      )}
    >
      <span>{label}</span>
      <span
        className={cn(
          'inline-flex h-5 min-w-5 items-center justify-center rounded-label px-1.5 text-label font-bold tabular-nums',
          selected ? 'bg-main-chosen-line' : 'bg-line-soft text-ink-quiet',
        )}
      >
        {count}
      </span>
    </button>
  )
}

/** Card to choose one record from a few, tinted with a check when chosen. */
export function WsChoiceCard({
  selected,
  disabled = false,
  onClick,
  children,
}: {
  selected: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full shrink-0 flex-col items-start gap-0.5 rounded-md border px-3.5 py-2.5 text-left outline-none focus-visible:outline-3 focus-visible:outline-focus disabled:cursor-default',
        selected
          ? 'border-main-chosen-line bg-main-chosen-bg'
          : 'border-line bg-surface enabled:hover:bg-page',
      )}
    >
      {children}
    </button>
  )
}

/** Quiet grey area for what is true now, before a change. */
export function WsQuietBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line bg-line-soft px-3.5 py-3">
      {children}
    </div>
  )
}

const SPLIT_SIDE: Record<'bill' | 'admit' | 'discharge' | 'drugs', string> = {
  bill: 'md:w-popup-bill-side',
  admit: 'md:w-popup-admit-side',
  discharge: 'md:w-popup-discharge-side',
  drugs: 'md:w-popup-drugs-side',
}

/**
 * Two columns of a large pop-up. The narrow one is the patient at the left
 * (New bill) or the summary at the right (Admit, Discharge).
 */
export function WsSplitPopupBody({
  left,
  right,
  layout = 'bill',
}: {
  left: React.ReactNode
  right: React.ReactNode
  layout?: 'bill' | 'admit' | 'discharge' | 'drugs'
}) {
  const narrowLeft = layout === 'bill'
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div
        className={cn(
          'flex w-full flex-col gap-3 border-b border-line px-6 py-5 md:overflow-y-auto md:border-r md:border-b-0',
          narrowLeft
            ? cn('shrink-0 md:px-5', SPLIT_SIDE[layout])
            : 'min-w-0 md:flex-1',
        )}
      >
        {left}
      </div>
      <div
        className={cn(
          'flex w-full min-w-0 flex-col gap-3 px-6 py-5 md:overflow-y-auto',
          narrowLeft ? 'md:flex-1 md:px-5' : cn('shrink-0', SPLIT_SIDE[layout]),
        )}
      >
        {right}
      </div>
    </div>
  )
}
