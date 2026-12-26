import { forwardRef, useState } from 'react'
import type * as React from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  History,
  Minus,
  MoreHorizontal,
  Plus,
  Printer,
  Search,
  Smartphone,
  X,
} from 'lucide-react'
import { cn } from 'cn'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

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

export function SharedIcon({
  name,
  className,
}: {
  name: SharedIconName
  className?: string
}) {
  const cls = cn('h-4 w-4 shrink-0', className)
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
    <h2 className={cn('truncate text-lg font-bold text-ink', className)}>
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
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <h4 className={cn('text-item font-semibold text-ink', className)}>
      {children}
    </h4>
  )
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
  size?: 'label' | 'table' | 'item' | 'section' | 'cash' | 'amount'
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
}: {
  tone?: 'ok' | 'warn' | 'main' | 'bad'
  icon: SharedIconName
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
        'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
        cls,
      )}
    >
      <SharedIcon name={icon} className="h-3.5 w-3.5" />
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
  className,
}: {
  ariaLabel: string
  value: T
  options: readonly UnderlineTabOption<T>[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'flex items-center gap-5 border-b border-line-soft overflow-x-auto',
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
              '-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 pb-2 text-item whitespace-nowrap outline-none focus-visible:outline-3 focus-visible:outline-focus',
              selected
                ? 'border-main font-semibold text-main-dark'
                : 'border-transparent font-medium text-ink-quiet hover:text-ink',
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.badge === 'number' && opt.badge > 0 ? (
              <span
                className={cn(
                  'inline-flex min-w-5 items-center justify-center rounded-label px-1.5 py-0.5 text-label font-bold tabular-nums',
                  selected
                    ? 'bg-main-chosen-bg text-main-dark'
                    : 'bg-line-soft text-ink-quiet',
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
    compact?: boolean
    active?: boolean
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
    compact = false,
    active = false,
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

  return (
    <div className={cn('relative flex items-center', className)}>
      <Search
        aria-hidden
        className={cn(
          'pointer-events-none absolute left-3 text-ink-quiet',
          compact ? 'h-3.5 w-3.5 left-2.5' : 'h-4 w-4',
        )}
      />
      <input
        ref={ref}
        type="text"
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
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
          } else if (e.key === 'Enter' && onEnter) {
            e.preventDefault()
            onEnter()
          }
        }}
        className={cn(
          'w-full rounded-md border bg-surface text-table text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring',
          compact ? 'h-control-sm pr-7 pl-8' : 'h-control pr-8 pl-9',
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
        <div className="absolute top-full right-0 z-20 mt-1 max-h-60 w-72 max-w-full overflow-y-auto rounded-md border border-line bg-surface shadow-lg">
          {results!.length === 0 ? (
            <div className="px-3 py-2 text-table text-ink-quiet">
              {emptyText}
            </div>
          ) : (
            results!.map((r) => (
              <button
                key={r.key}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onSelectResult?.(r.key)
                }}
                className="flex w-full items-center justify-between gap-2 border-b border-line-soft px-3 py-2 text-left text-table hover:bg-page last:border-b-0"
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
    selectOnFocus?: boolean
    autoFocus?: boolean
    onChange: (digitsOnly: string) => void
    onEnter?: () => void
    className?: string
  }
>(function WsMoneyInput(
  {
    value,
    suffix,
    placeholder = '0',
    ariaLabel,
    size = 'cash',
    selectOnFocus = false,
    autoFocus = false,
    onChange,
    onEnter,
    className,
  },
  ref,
) {
  return (
    <div className={cn('relative flex items-center', className)}>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ''))}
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
          'h-control-lg w-full rounded-md border border-main bg-surface px-3 font-bold text-ink tabular-nums outline-none focus:ring-2 focus:ring-field-ring',
          suffix ? 'pr-14' : 'pr-3',
          size === 'cash' ? 'text-cash' : 'text-item',
        )}
      />
      {suffix ? (
        <span className="pointer-events-none absolute right-3 text-table text-ink-quiet">
          {suffix}
        </span>
      ) : null}
    </div>
  )
})

export function WsTextInput({
  value,
  type = 'text',
  placeholder,
  maxLength,
  ariaLabel,
  focusedBorder = false,
  onChange,
  className,
}: {
  value: string
  type?: 'text' | 'tel' | 'date' | 'time'
  placeholder?: string
  maxLength?: number
  ariaLabel?: string
  focusedBorder?: boolean
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <input
      type={type}
      value={value}
      maxLength={maxLength}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-control w-full rounded-md border bg-surface px-3 text-table text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring',
        focusedBorder ? 'border-main' : 'border-field-edge',
        className,
      )}
    />
  )
}

export function WsTextarea({
  value,
  placeholder,
  maxLength,
  rows = 3,
  ariaLabel,
  onChange,
  className,
}: {
  value: string
  placeholder?: string
  maxLength?: number
  rows?: number
  ariaLabel?: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <textarea
      value={value}
      maxLength={maxLength}
      rows={rows}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'w-full rounded-md border border-field-edge bg-surface px-3 py-2 text-table text-ink placeholder:text-ink-quiet outline-none focus:border-main focus:ring-2 focus:ring-field-ring',
        className,
      )}
    />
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

export function WsInlineQty({
  value,
  decreaseLabel,
  increaseLabel,
  onDecrease,
  onIncrease,
}: {
  value: number
  decreaseLabel: string
  increaseLabel: string
  onDecrease: () => void
  onIncrease: () => void
}) {
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label={decreaseLabel}
        onClick={onDecrease}
        className="flex h-6 w-6 items-center justify-center rounded-sm border border-line bg-surface text-ink hover:bg-page"
      >
        <Minus className="h-3 w-3" aria-hidden />
      </button>
      <span className="min-w-5 text-center text-table font-semibold text-ink tabular-nums">
        {value}
      </span>
      <button
        type="button"
        aria-label={increaseLabel}
        onClick={onIncrease}
        className="flex h-6 w-6 items-center justify-center rounded-sm border border-line bg-surface text-ink hover:bg-page"
      >
        <Plus className="h-3 w-3" aria-hidden />
      </button>
    </div>
  )
}

export interface WsTableColumn {
  key: string
  label: string
  align?: 'left' | 'center' | 'right'
}

export function WsTable({
  columns,
  children,
  className,
}: {
  columns: readonly WsTableColumn[]
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-line-soft text-label font-semibold text-ink-quiet">
            {columns.map((col, idx) => (
              <th
                key={col.key}
                className={cn(
                  'py-2 px-2 whitespace-nowrap',
                  idx === 0 && 'rounded-l-sm pl-2.5',
                  idx === columns.length - 1 && 'rounded-r-sm pr-2.5',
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
  className,
}: {
  children: React.ReactNode
  cancelled?: boolean
  className?: string
}) {
  return (
    <tr
      className={cn(
        'group border-b border-line-soft last:border-b-0',
        cancelled && 'opacity-50 line-through',
        className,
      )}
    >
      {children}
    </tr>
  )
}

export function WsTableCell({
  children,
  align = 'left',
  first = false,
  last = false,
  className,
}: {
  children: React.ReactNode
  align?: 'left' | 'center' | 'right'
  first?: boolean
  last?: boolean
  className?: string
}) {
  return (
    <td
      className={cn(
        'py-2.5 px-2 text-table text-ink',
        first && 'pl-2.5',
        last && 'pr-2.5',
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
  className,
}: {
  children: React.ReactNode
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-2 px-2 py-2 text-left hover:bg-page',
        className,
      )}
    >
      {children}
    </button>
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
      className="inline-flex min-h-7 shrink-0 items-center rounded-full border border-line bg-surface px-3 py-1 text-label font-semibold text-main-dark transition-colors duration-[var(--time-press)] outline-none hover:border-main hover:bg-main-chosen-bg focus-visible:outline-3 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50"
    >
      {label}
    </button>
  )
}

export function WsSplitPopupBody({
  left,
  right,
}: {
  left: React.ReactNode
  right: React.ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <div className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-b border-line p-5 md:w-ws-pay md:border-r md:border-b-0">
        {left}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        {right}
      </div>
    </div>
  )
}
