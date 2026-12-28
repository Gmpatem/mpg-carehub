import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface WorkPageProps {
  /** Page title (24 px bold). Omit when nested inside a frame that renders the page title. */
  title?: string
  /** Optional subtitle/patient summary beside or under the title. */
  subtitle?: React.ReactNode
  /** Optional top-right secondary actions. */
  headerActions?: React.ReactNode
  /** Optional notice banner at the top of the page content. */
  notice?: React.ReactNode
  /** Optional pinned search box / form controls above the scrollable table area. */
  controls?: React.ReactNode
  /** Scrollable left workspace (table or form). */
  children: React.ReactNode
  /** Right 304 px SidePanel (moves under content below 900 px). */
  panel: React.ReactNode
  className?: string
}

export function WorkPage({
  title,
  subtitle,
  headerActions,
  notice,
  controls,
  children,
  panel,
  className,
}: WorkPageProps) {
  return (
    <section
      data-slot="work-page"
      className={cn(
        '@container flex min-h-0 w-full max-w-content flex-1 flex-col gap-4 animate-page',
        className,
      )}
    >
      {title || subtitle || headerActions ? (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-3">
            {title ? (
              <h2 className="text-2xl font-bold text-ink">{title}</h2>
            ) : null}
            {subtitle ? (
              <div className="text-base text-ink-quiet">{subtitle}</div>
            ) : null}
          </div>
          {headerActions ? (
            <div className="flex flex-wrap items-center gap-2">
              {headerActions}
            </div>
          ) : null}
        </header>
      ) : null}

      {notice ? <div className="shrink-0">{notice}</div> : null}

      {/* Beside a list there is no room for both: the panel goes below. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto @4xl:flex-row @4xl:items-stretch @4xl:overflow-visible">
        <div className="flex min-w-0 flex-col gap-4 @4xl:min-h-0 @4xl:flex-1">
          {controls ? <div className="shrink-0">{controls}</div> : null}
          <div className="@4xl:min-h-0 @4xl:flex-1 @4xl:overflow-y-auto">
            {children}
          </div>
        </div>
        {panel ? (
          <div className="w-full shrink-0 @max-4xl:*:w-full! @max-4xl:*:border-t! @max-4xl:*:border-l-0! @4xl:w-panel">
            {panel}
          </div>
        ) : null}
      </div>
    </section>
  )
}
