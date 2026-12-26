import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface ListPageProps {
  /** Page title (24 px bold). Omit or set hideHeader when PageHeader renders the title. */
  title?: string
  /** Hide the inner header when PageHeader already shows the page title and actions. */
  hideHeader?: boolean
  /** Optional detail or count beside the title. */
  subtitle?: React.ReactNode
  /** Primary action button at top right. */
  action?: React.ReactNode
  /** Optional notice banner at the top of the page content. */
  notice?: React.ReactNode
  /** Optional pinned search box and filter controls above the table. */
  controls?: React.ReactNode
  /** Scroll the body wrapper itself (true) or let child layout manage scrolling (false). */
  scrollBody?: boolean
  /** Optional ref to the scrolling body wrapper. */
  bodyRef?: React.RefObject<HTMLDivElement | null>
  /** Optional scroll handler on the scrolling body wrapper. */
  onBodyScroll?: (event: React.UIEvent<HTMLDivElement>) => void
  /** Full-width scrollable table or empty/loading state. */
  children: React.ReactNode
  className?: string
}

export function ListPage({
  title,
  hideHeader = false,
  subtitle,
  action,
  notice,
  controls,
  scrollBody = true,
  bodyRef,
  onBodyScroll,
  children,
  className,
}: ListPageProps) {
  return (
    <section
      data-slot="list-page"
      className={cn(
        'flex min-h-0 w-full max-w-content flex-1 flex-col gap-4 animate-page',
        className,
      )}
    >
      {!hideHeader && (title || subtitle || action) ? (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-3">
            {title ? (
              <h2 className="text-2xl font-bold text-ink">{title}</h2>
            ) : null}
            {subtitle ? (
              <div className="text-base text-ink-quiet">{subtitle}</div>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </header>
      ) : null}

      {notice ? <div className="shrink-0">{notice}</div> : null}

      {controls ? (
        <div className="flex shrink-0 flex-col gap-3">{controls}</div>
      ) : null}

      <div
        ref={bodyRef}
        onScroll={onBodyScroll}
        className={cn(
          'min-h-0 min-w-0 flex-1',
          scrollBody ? 'overflow-y-auto' : 'flex flex-col',
        )}
      >
        {children}
      </div>
    </section>
  )
}
