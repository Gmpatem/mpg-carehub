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
  /** Coloured word at the right of line 2. */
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
  /** Card over the list, such as a message for the person who starts. */
  notice?: React.ReactNode
  /** Fixed at the bottom of the pane. */
  foot?: React.ReactNode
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

const TEXT_TONE: Record<QueueStatusTone, string> = {
  ok: 'text-ok-area-ink',
  warn: 'text-warn-ink',
  bad: 'text-bad-ink',
  info: 'text-ink-menu',
}

export function QueueList({
  tabs,
  search,
  notice,
  foot,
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
        'flex h-full min-h-0 w-full flex-col bg-page md:w-queue md:shrink-0 md:border-r md:border-line',
        className,
      )}
    >
      <div className="flex shrink-0 flex-col gap-4 px-5 pt-4 pb-3">
        {tabs}
        {search}
        {notice}
      </div>

      <div
        role="listbox"
        aria-label={ariaLabel}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-4"
      >
        {!hasAnyItems && emptyMessage ? (
          <div className="px-2 py-6 text-center text-table text-ink-quiet">
            {emptyMessage}
          </div>
        ) : null}
        {groups.map((group) =>
          group.items.length === 0 ? null : (
            <div
              key={group.id}
              role="group"
              aria-label={group.label}
              className="flex flex-col"
            >
              <div className="flex items-center justify-between gap-2 pb-2">
                <span className="text-item font-bold text-ink-menu">
                  {group.label}
                </span>
                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-label bg-line px-1.5 text-label font-bold text-ink-menu tabular-nums">
                  {group.count}
                </span>
              </div>
              <div className="divide-y divide-line border-t border-line">
                {group.items.map((item) => {
                  const selected = item.id === selectedId
                  return (
                    <div key={item.id} className="flex">
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => onSelect(item.id)}
                        className={cn(
                          'relative -mx-1.5 flex min-h-row-waiting min-w-0 flex-1 flex-col justify-center gap-1.5 rounded-md px-3 py-2 text-left outline-none focus-visible:outline-3 focus-visible:outline-focus',
                          selected
                            ? 'bg-main-chosen-bg shadow-row-bar'
                            : 'hover:bg-line-soft',
                          item.glow && 'animate-glow',
                        )}
                      >
                        <span className="flex w-full items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              'min-w-0 flex-1 truncate text-item font-bold',
                              selected ? 'text-main-dark' : 'text-ink',
                            )}
                          >
                            {item.name}
                          </span>
                          {item.time ? (
                            <span className="shrink-0 text-table text-ink-quiet tabular-nums">
                              {item.time}
                            </span>
                          ) : null}
                        </span>
                        <span className="flex w-full items-baseline justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-table text-ink-quiet">
                            {item.subtitle}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 text-label font-bold',
                              TEXT_TONE[item.statusTone ?? 'info'],
                            )}
                          >
                            {item.statusLabel}
                          </span>
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          ),
        )}
      </div>
      {foot ? (
        <div className="shrink-0 border-t border-line px-5 py-3.5">{foot}</div>
      ) : null}
    </div>
  )
}
