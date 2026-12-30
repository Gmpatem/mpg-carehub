import { useLayoutEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { Check } from 'lucide-react'
import {
  SharedIcon,
  WsText,
  type SharedIconName,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

/** Page of cards under the header: room around them, one scroll area. */
export function CardPage({
  children,
  footer,
  wideEdges = false,
}: {
  children: React.ReactNode
  /** Bar that stays at the bottom of the window. */
  footer?: React.ReactNode
  /** Starts lower, for a page without tabs. */
  wideEdges?: boolean
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        data-card-page
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-4 pb-6 md:px-page',
          wideEdges ? 'md:pt-6.5' : 'md:pt-7.5',
        )}
      >
        {children}
      </div>
      {footer ? (
        <div className="mx-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-strong/70 pt-3 pb-4 md:mx-page md:pb-7">
          {footer}
        </div>
      ) : null}
    </div>
  )
}

/** Title line of a page that belongs to another page. */
export function CardPageHead({
  backLabel,
  onBack,
  children,
}: {
  backLabel: string
  onBack: () => void
  children?: React.ReactNode
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 md:pb-1">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-8 items-center gap-2 rounded-sm text-item md:ml-4 font-semibold text-main-dark outline-none hover:underline focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
      >
        <SharedIcon name="arrow-left" />
        <span>{backLabel}</span>
      </button>
      {children}
    </div>
  )
}

/** Numbered steps of a page: done, now, and still to come. */
export function StepTrail({
  steps,
  current,
}: {
  steps: readonly string[]
  /** Position of the step in use, from 0. */
  current: number
}) {
  return (
    <ol className="flex shrink-0 flex-wrap items-center gap-3 md:pr-14">
      {steps.map((step, at) => {
        const done = at < current
        const now = at === current
        return (
          <li
            key={step}
            aria-current={now ? 'step' : undefined}
            className="flex items-center gap-3"
          >
            {at > 0 ? (
              <span aria-hidden className="h-px w-10 bg-line-strong" />
            ) : null}
            <span
              aria-hidden
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-full text-label font-bold',
                done
                  ? 'bg-ok-bg text-ok-area-ink'
                  : now
                    ? 'bg-main text-on-main'
                    : 'bg-disabled-bg text-ink-quiet',
              )}
            >
              {done ? <Check className="h-4 w-4" /> : at + 1}
            </span>
            <span
              className={cn(
                'text-item font-semibold',
                now ? 'text-main-dark' : 'text-ink-quiet max-sm:sr-only',
              )}
            >
              {step}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** White card that holds one table, with its bar above and its line below. */
export function WsCard({
  children,
  label,
}: {
  children: React.ReactNode
  /** Name of the card for a screen reader. */
  label?: string
}) {
  return (
    <section
      aria-label={label}
      className="shrink-0 overflow-hidden rounded-card border border-line-strong/70 bg-surface"
    >
      {children}
    </section>
  )
}

/** Line over the table of a card: search or title at the left, the rest right. */
export function CardBar({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-h-card-bar flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 md:px-4.5',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function CardTitle({
  title,
  body,
}: {
  title: React.ReactNode
  body?: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h2 className="min-w-0 text-base font-bold text-ink">{title}</h2>
      {body ? <WsText tone="quiet">{body}</WsText> : null}
    </div>
  )
}

export function CardFoot({
  children,
  end,
}: {
  children: React.ReactNode
  end?: React.ReactNode
}) {
  return (
    <div className="flex min-h-card-foot flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-1.5 md:px-4.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-table text-ink">
        {children}
      </div>
      {end ? (
        <div className="flex flex-wrap items-center gap-2">{end}</div>
      ) : null}
    </div>
  )
}

/** Previous and next page of the table in a card. */
export function CardPager({
  previousLabel,
  nextLabel,
  page,
  pages,
  onPage,
}: {
  previousLabel: string
  nextLabel: string
  /** From 0. */
  page: number
  pages: number
  onPage: (page: number) => void
}) {
  return (
    <>
      <Button
        type="button"
        variant="other"
        size="sm"
        disabled={page <= 0}
        onClick={() => onPage(page - 1)}
      >
        <SharedIcon name="chevron-right" className="rotate-180" />
        {previousLabel}
      </Button>
      <Button
        type="button"
        variant="other"
        size="sm"
        disabled={page >= pages - 1}
        onClick={() => onPage(page + 1)}
      >
        {nextLabel}
        <SharedIcon name="chevron-right" />
      </Button>
    </>
  )
}

/** Filters of a card: words with a count, the chosen one tinted. */
export function FilterPills<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string
  value: T
  options: readonly { value: T; label: string; count?: number }[]
  onChange: (value: T) => void
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex min-w-0 items-center gap-2 overflow-x-auto"
    >
      {options.map((option) => {
        const chosen = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={chosen}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1 rounded-md border px-2.5 text-table whitespace-nowrap outline-none focus-visible:outline-3 focus-visible:-outline-offset-2 focus-visible:outline-focus pointer-coarse:h-11',
              chosen
                ? 'border-main-chosen-line bg-main-chosen-bg font-bold text-main-dark'
                : 'border-transparent text-ink-quiet hover:bg-page hover:text-ink',
            )}
          >
            <span>{option.label}</span>
            {option.count === undefined ? null : <span>{option.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export interface CardTableColumn<T> {
  key: string
  /** Head of the column; empty for buttons and arrows. */
  label: string
  /** Part of the width in per cent. Columns without it share the rest. */
  width?: number
  align?: 'right' | 'center'
  /** On a phone a row is a small card: this cell takes the full width of it. */
  full?: boolean
  /** Left out on a phone, such as the arrow at the end of a row. */
  wideOnly?: boolean
  render: (row: T) => React.ReactNode
}

/** Enter goes to the next field of the table, as on a paper form. */
function toNextField(e: React.KeyboardEvent<HTMLElement>) {
  const from = e.target
  if (e.key !== 'Enter' || e.repeat || !(from instanceof HTMLInputElement)) {
    return
  }
  e.preventDefault()
  const all = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input')]
  all[all.indexOf(from) + 1]?.focus()
}

/**
 * The table of a card. The columns are fixed, so nothing moves while someone
 * types. On a phone each row stands on its own with the names of its fields.
 */
export function CardTable<T>({
  columns,
  rows,
  rowKey,
  rowLabel,
  onOpen,
  fields = false,
  bordered = false,
  minRows,
  bodyRef,
}: {
  columns: readonly CardTableColumn<T>[]
  rows: readonly T[]
  rowKey: (row: T) => string
  /** Name of a row, for the button that opens it. */
  rowLabel?: (row: T) => string
  /** Press anywhere on the row. The first cell holds the button for the keyboard. */
  onOpen?: (row: T) => void
  /** The rows hold fields to fill in, so they are a little higher. */
  fields?: boolean
  /** Its own edge, for a table inside a pop-up. */
  bordered?: boolean
  /** Keeps the height of so many rows, so a page with fewer does not jump. */
  minRows?: number
  bodyRef?: React.Ref<HTMLTableSectionElement>
}) {
  return (
    <div
      className={cn(
        bordered &&
          'shrink-0 overflow-hidden rounded-md border border-line-strong/70',
      )}
    >
      <table className="w-full table-fixed border-collapse max-md:block">
        <colgroup className="max-md:hidden">
          {columns.map((col) => (
            <col
              key={col.key}
              style={col.width ? { width: `${col.width}%` } : undefined}
            />
          ))}
        </colgroup>
        <thead className="max-md:sr-only">
          <tr className="h-card-head bg-head text-label font-semibold text-ink-quiet">
            {columns.map((col, at) => (
              <th
                key={col.key}
                className={cn(
                  'px-3 font-semibold',
                  at === 0 && 'pl-3.5',
                  at === columns.length - 1 && 'pr-4',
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
        <tbody
          ref={bodyRef}
          className="max-md:block"
          onKeyDown={fields ? toNextField : undefined}
        >
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onOpen ? () => onOpen(row) : undefined}
              className={cn(
                'border-b border-line-strong/50 max-md:grid max-md:grid-cols-2 max-md:items-end max-md:gap-x-4 max-md:gap-y-3 max-md:px-4 max-md:py-3.5',
                bordered && 'last:border-b-0',
                fields ? 'md:h-card-row-fields' : 'md:h-card-row',
                onOpen && 'cursor-pointer hover:bg-page',
              )}
            >
              {columns.map((col, at) => {
                const content = col.render(row)
                const opens = Boolean(onOpen) && at === 0
                return (
                  <td
                    key={col.key}
                    className={cn(
                      'text-table text-ink max-md:block max-md:min-w-0 md:px-3 md:py-1.5',
                      at === 0 && 'md:pl-3.5',
                      at === columns.length - 1 && 'md:pr-4',
                      (at === 0 || col.full) && 'max-md:col-span-2',
                      (col.wideOnly ||
                        content === null ||
                        content === undefined) &&
                        'max-md:hidden',
                      !col.label && at > 0 && 'max-md:justify-self-end',
                      col.align === 'right'
                        ? 'md:text-right'
                        : col.align === 'center'
                          ? 'md:text-center'
                          : 'text-left',
                    )}
                  >
                    {at > 0 && col.label ? (
                      <span className="mb-1 block text-label text-ink-quiet md:hidden">
                        {col.label}
                      </span>
                    ) : null}
                    {opens ? (
                      <button
                        type="button"
                        aria-label={rowLabel?.(row)}
                        onClick={(e) => {
                          e.stopPropagation()
                          onOpen?.(row)
                        }}
                        className="block max-w-full rounded-sm text-left outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                      >
                        {content}
                      </button>
                    ) : (
                      content
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
          {minRows && rows.length < minRows ? (
            <tr
              aria-hidden
              className="max-md:hidden"
              style={{
                height: `calc((${minRows} - ${rows.length}) * var(--high-card-row))`,
              }}
            >
              <td colSpan={columns.length} />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  )
}

/**
 * How many rows of a card fit in the window, so a page of the table never needs
 * to scroll: 9 on a small laptop, more on a tall screen.
 */
export function useRowsThatFit(least = 5, onPhone = 20) {
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const [fit, setFit] = useState(9)
  useLayoutEffect(() => {
    const measure = () => {
      const body = bodyRef.current
      if (!body) return
      if (window.matchMedia('(max-width: 899px)').matches) {
        setFit(onPhone)
        return
      }
      const area = body.closest<HTMLElement>('[data-card-page]')
      const css = getComputedStyle(document.documentElement)
      const high = (name: string) =>
        Number.parseFloat(css.getPropertyValue(name)) || 0
      const top = body.getBoundingClientRect().top + (area?.scrollTop ?? 0)
      const free = window.innerHeight - top - high('--high-card-foot') - 70
      const row = high('--high-card-row') || 55
      setFit(Math.max(least, Math.floor(free / row)))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  })
  return { bodyRef, fit }
}

/** Bold name with a quiet line under it, the first cell of most rows. */
export function CellName({
  name,
  detail,
  aside,
}: {
  name: React.ReactNode
  detail?: React.ReactNode
  /** Small sign beside the name. */
  aside?: React.ReactNode
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate text-item font-bold text-ink">{name}</span>
        {aside}
      </span>
      {detail ? (
        <span className="truncate text-label text-ink-quiet">{detail}</span>
      ) : null}
    </span>
  )
}

/** Grey strip over the tabs of a pop-up: two large figures and a button. */
export function CardFigures({
  figures,
  action,
}: {
  figures: readonly { key: string; label: React.ReactNode; value: string }[]
  action?: React.ReactNode
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-md bg-page px-4 py-3">
      {figures.map((figure) => (
        <div
          key={figure.key}
          className="flex min-w-32 flex-1 flex-col gap-0.5 md:w-1/4 md:flex-none"
        >
          <span className="truncate text-label text-ink-quiet">
            {figure.label}
          </span>
          <span className="text-dialog font-bold text-ink">{figure.value}</span>
        </div>
      ))}
      {action ? <div className="ml-auto">{action}</div> : null}
    </div>
  )
}

/** Value that cannot be changed here, in the shape of a field. */
export function WsReadBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-control items-center rounded-md border border-field-edge bg-surface px-3 text-item text-ink">
      <span className="min-w-0 truncate">{children}</span>
    </div>
  )
}

/** Small line under a field in a row of a table that says what is wrong. */
export function CellError({ children }: { children?: React.ReactNode }) {
  if (!children) return null
  return (
    <span role="alert" className="mt-0.5 block text-label text-bad-ink">
      {children}
    </span>
  )
}

/** Label of a small state in the text of a footer, with its sign. */
export function QuietSign({
  icon,
  children,
}: {
  icon: SharedIconName
  children: React.ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-2 text-table text-ink-quiet">
      <SharedIcon name={icon} />
      {children}
    </span>
  )
}
