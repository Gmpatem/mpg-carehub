import type * as React from 'react'
import { cn } from 'cn'

export interface WorkPageProps {
  /** Page title (24 px bold). */
  title: string
  /** Optional subtitle/patient summary beside or under the title. */
  subtitle?: React.ReactNode
  /** Optional top-right secondary actions. */
  headerActions?: React.ReactNode
  /** Optional notice banner at the top of the page content. */
  notice?: React.ReactNode
  /** Left main workspace (search box, table or form). */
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
  children,
  panel,
  className,
}: WorkPageProps) {
  return (
    <section
      data-slot="work-page"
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
        {headerActions ? (
          <div className="flex flex-wrap items-center gap-2">
            {headerActions}
          </div>
        ) : null}
      </header>

      {notice}

      <div className="flex flex-col gap-4 md:flex-row md:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
        <div className="w-full shrink-0 md:w-panel">{panel}</div>
      </div>
    </section>
  )
}
