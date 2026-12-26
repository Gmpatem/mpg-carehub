import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface RowListProps {
  children: React.ReactNode
  ariaLabel?: string
  /** Rows stand as rounded cards inside the edges of the panel. */
  inset?: boolean
  className?: string
}

export function RowList({
  children,
  ariaLabel,
  inset = false,
  className,
}: RowListProps) {
  return (
    <div
      role="list"
      aria-label={ariaLabel}
      data-slot="row-list"
      data-inset={inset || undefined}
      className={cn(
        inset ? 'group/list px-3' : 'divide-y divide-line-soft',
        className,
      )}
    >
      {children}
    </div>
  )
}

export interface RowListItemProps {
  selected?: boolean
  /** Highlight briefly when a row updates from another computer. */
  highlighted?: boolean
  /** Tall 51 px variant for patient rows. */
  tall?: boolean
  /** Rounded card with room around two lines, for RowList inset. */
  card?: boolean
  onClick?: () => void
  href?: string
  children: React.ReactNode
  className?: string
}

export function RowListItem({
  selected = false,
  highlighted = false,
  tall = false,
  card = false,
  onClick,
  href,
  children,
  className,
}: RowListItemProps) {
  const classes = cn(
    'relative flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-[-3px]',
    tall ? 'min-h-row-patient' : card ? 'min-h-row-queue' : 'min-h-row',
    card && 'items-start rounded-md border border-transparent px-3 pt-4 pb-3',
    selected
      ? cn('bg-main-chosen-bg text-ink', card && 'border-main-chosen-line')
      : 'bg-surface text-ink hover:bg-page',
    highlighted && 'animate-glow',
    className,
  )
  const content = (
    <>
      {selected ? (
        <span
          aria-hidden
          className={cn(
            'absolute left-0 w-active-bar bg-main',
            card ? 'inset-y-3 rounded-r-sm' : 'inset-y-0',
          )}
        />
      ) : null}
      {card && !selected ? (
        <span
          aria-hidden
          className="absolute inset-x-2 bottom-0 border-b border-line"
        />
      ) : null}
      {children}
    </>
  )
  if (href) {
    return (
      <div role="listitem">
        <a
          href={href}
          aria-current={selected ? 'true' : undefined}
          onClick={(e) => {
            if (
              e.metaKey ||
              e.ctrlKey ||
              e.shiftKey ||
              e.altKey ||
              e.button !== 0
            )
              return
            e.preventDefault()
            onClick?.()
          }}
          className={classes}
        >
          {content}
        </a>
      </div>
    )
  }
  if (onClick) {
    return (
      <div role="listitem">
        <button
          type="button"
          aria-pressed={selected}
          onClick={onClick}
          className={classes}
        >
          {content}
        </button>
      </div>
    )
  }
  return (
    <div role="listitem" className={classes}>
      {content}
    </div>
  )
}
