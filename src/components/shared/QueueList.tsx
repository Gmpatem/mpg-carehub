import type * as React from 'react'
import { cn } from '@/lib/cn'

export type QueueStatusTone = 'ok' | 'warn' | 'bad' | 'info'

export interface QueueListItem {
  id: string
  /** Primary name shown on line 1. */
  name: string
  /** Short time or meta shown at right of line 1. */
  time?: string
  /** Number/subtitle shown on line 2. */
  subtitle: string
  /** Status label with dot shown at right of line 2. */
  statusLabel: string
  statusTone?: QueueStatusTone
  /** Optional glow key triggered when another computer updates the row. */
  glow?: boolean
}

export interface QueueListGroup {
  id: string
  label: string
  count: number
  items: readonly QueueListItem[]
}

export interface QueueListProps {
  /** Optional Tabs slot at top of the queue pane. */
  tabs?: React.ReactNode
  /** Optional SearchBox slot directly under the tabs. */
  search?: React.ReactNode
  /** Optional subtle slot below search (e.g., notice or filter chips). */
  afterSearch?: React.ReactNode
  /** Grouped queue items. */
  groups: readonly QueueListGroup[]
  selectedId?: string | null
  onSelect: (id: string) => void
  /** Empty message shown inside the list pane when no groups have items. */
  emptyMessage?: React.ReactNode
  /** Optional accessible label for the list. */
  ariaLabel?: string
  className?: string
}

const DOT_TONE: Record<QueueStatusTone, string> = {
  ok: 'bg-ok-ink',
  warn: 'bg-warn-ink',
  bad: 'bg-danger',
  info: 'bg-ink-quiet',
}

const TEXT_TONE: Record<QueueStatusTone, string> = {
  ok: 'text-ok-ink',
  warn: 'text-warn-ink',
  bad: 'text-bad-ink',
  info: 'text-ink-quiet',
}

export function QueueList({
  tabs,
  search,
  afterSearch,
  groups,
  selectedId,
  onSelect,
  emptyMessage,
  ariaLabel,
  className,
}: QueueListProps) {
  const hasAnyItems = groups.some((g) => g.items.length > 0)

  return (
    <div
      data-slot="queue-list"
      className={cn(
        'flex h-full min-h-0 w-full flex-col gap-3 bg-page p-3 md:w-queue md:shrink-0 md:border-r md:border-line',
        className,
      )}
    >
      {tabs ? <div className="shrink-0">{tabs}</div> : null}
      {search ? <div className="shrink-0">{search}</div> : null}
      {afterSearch ? <div className="shrink-0">{afterSearch}</div> : null}

      <div
        role="listbox"
        aria-label={ariaLabel}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
      >
        {!hasAnyItems ? (
          emptyMessage ? (
            <div className="px-2 py-6 text-center text-sm text-ink-quiet">
              {emptyMessage}
            </div>
          ) : null
        ) : (
          groups.map((group) => {
            if (group.items.length === 0) return null
            return (
              <div key={group.id} className="flex flex-col gap-1">
                <div className="flex items-center justify-between px-1.5 text-xs font-semibold text-ink-quiet">
                  <span>{group.label}</span>
                  <span className="tabular-nums">{group.count}</span>
                </div>
                <div className="flex flex-col gap-1">
                  {group.items.map((item) => {
                    const selected = item.id === selectedId
                    const tone = item.statusTone ?? 'info'
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => onSelect(item.id)}
                        className={cn(
                          'flex w-full flex-col gap-0.5 rounded-md border px-3 py-2 text-left transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
                          selected
                            ? 'border-line border-l-4 border-l-main bg-surface'
                            : 'border-transparent bg-transparent hover:bg-surface/70',
                          item.glow && 'animate-glow',
                        )}
                      >
                        <div className="flex w-full items-baseline justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-base font-bold text-ink">
                            {item.name}
                          </span>
                          {item.time ? (
                            <span className="shrink-0 text-xs text-ink-quiet tabular-nums">
                              {item.time}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-xs text-ink-quiet">
                            {item.subtitle}
                          </span>
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold',
                              TEXT_TONE[tone],
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                'h-2 w-2 rounded-full',
                                DOT_TONE[tone],
                              )}
                            />
                            <span>{item.statusLabel}</span>
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
