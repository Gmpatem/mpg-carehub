import type * as React from 'react'
import { cn } from 'cn'

export interface ListPageProps {
  /** Page title (24 px bold). */
  title: string
  /** Optional detail or count beside the title. */
  subtitle?: React.ReactNode
  /** Primary action button at top right. */
  action?: React.ReactNode
  /** Optional notice banner at the top of the page content. */
  notice?: React.ReactNode
  /** Optional search box and filter controls above the table. */
  controls?: React.ReactNode
  /** Full-width table or empty/loading state. */
  children: React.ReactNode
  className?: string
}

export function ListPage({
  title,
  subtitle,
  action,
  notice,
  controls,
  children,
  className,
}: ListPageProps) {
  return (
    <section
      data-slot="list-page"
      className={cn(
        'flex w-full max-w-content flex-col gap-4 animate-page',
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold text-ink">{title}</h1>
          {subtitle ? (
            <div className="text-base text-ink-quiet">{subtitle}</div>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>

      {notice}

      {controls ? <div className="flex flex-col gap-3">{controls}</div> : null}

      <div className="min-w-0">{children}</div>
    </section>
  )
}
