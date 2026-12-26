import type * as React from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface QueuePageProps {
  /** Left QueueList pane (368 px desktop, 310 px tablet landscape, full screen on mobile when nothing selected). */
  queue: React.ReactNode
  /** Whether an item is currently open (controls mobile list vs detail view). */
  hasSelection: boolean
  /** Mobile back button label and handler. */
  backLabel: string
  onBack: () => void
  /** Scrollable open item workspace. */
  children: React.ReactNode
  /** Optional bottom ActionBar pinned to the open item area. */
  actionBar?: React.ReactNode
  className?: string
}

export function QueuePage({
  queue,
  hasSelection,
  backLabel,
  onBack,
  children,
  actionBar,
  className,
}: QueuePageProps) {
  return (
    <section
      data-slot="queue-page"
      className={cn(
        'flex min-h-0 w-full flex-1 overflow-hidden animate-page',
        className,
      )}
    >
      <div
        className={cn(
          'min-h-0 shrink-0',
          hasSelection ? 'hidden md:flex' : 'flex w-full md:w-auto',
        )}
      >
        {queue}
      </div>

      <div
        className={cn(
          'min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface',
          hasSelection ? 'flex' : 'hidden md:flex',
        )}
      >
        {hasSelection ? (
          <div className="shrink-0 border-b border-line px-4 py-2 md:hidden">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-control-sm items-center gap-1.5 text-sm font-semibold text-main-dark outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              <span>{backLabel}</span>
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-7 md:py-5">
          {children}
        </div>

        {actionBar ? <div className="shrink-0">{actionBar}</div> : null}
      </div>
    </section>
  )
}
