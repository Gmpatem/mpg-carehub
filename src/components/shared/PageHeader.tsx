import type * as React from 'react'
import { Menu } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface PageHeaderProps {
  /** Page title (24 px bold). */
  title: string
  /** Optional short detail shown quietly beside the title. */
  detail?: React.ReactNode
  /** TEST DATA small warn label shown on every page of a sample hospital. */
  testDataLabel?: string
  /** Shown only while offline, e.g. "No internet since 09:20". */
  offlineLabel?: string
  /** Optional mobile menu button handler (visible below 900 px). */
  onOpenMobileMenu?: () => void
  openMobileMenuLabel?: string
  /** Action buttons aligned right, main button last. */
  actions?: React.ReactNode
  /** NotificationBell slot at the far right. */
  bell?: React.ReactNode
  className?: string
}

export function PageHeader({
  title,
  detail,
  testDataLabel,
  offlineLabel,
  onOpenMobileMenu,
  openMobileMenuLabel,
  actions,
  bell,
  className,
}: PageHeaderProps) {
  return (
    <header
      data-slot="page-header"
      className={cn(
        'flex min-h-header shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2 md:pr-4.5 md:pl-5.5',
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2.5 md:gap-3">
        {onOpenMobileMenu ? (
          <button
            type="button"
            aria-label={openMobileMenuLabel}
            onClick={onOpenMobileMenu}
            className="flex h-control-sm w-control-sm shrink-0 items-center justify-center rounded-md border border-control bg-surface text-ink outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 md:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>
        ) : null}

        <h1 className="truncate text-2xl font-bold text-ink">{title}</h1>

        {detail ? (
          <span className="truncate text-item text-ink-quiet">{detail}</span>
        ) : null}

        {testDataLabel ? (
          <span className="inline-flex shrink-0 items-center rounded-label bg-warn-bg px-2 py-0.5 text-label font-bold text-warn-ink">
            {testDataLabel}
          </span>
        ) : null}

        {offlineLabel ? (
          <span className="inline-flex shrink-0 items-center rounded-label bg-warn-bg px-2 py-0.5 text-label font-bold text-warn-ink">
            {offlineLabel}
          </span>
        ) : null}
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {actions}
        {bell}
      </div>
    </header>
  )
}
