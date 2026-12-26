import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface ReportFigure {
  label: string
  value: React.ReactNode
}

export interface ReportPageProps {
  /** Report title (24 px bold). Omit or set hideHeader when PageHeader renders the title. */
  title?: string
  /** Hide inner header when PageHeader already displays title and actions. */
  hideHeader?: boolean
  /** Optional last updated note. */
  subtitle?: React.ReactNode
  /** Top-right action (e.g. Export to Excel). */
  action?: React.ReactNode
  /** Date and report choice controls. */
  controls?: React.ReactNode
  /** Row of key figures (no charts in test version). */
  figures?: readonly ReportFigure[]
  /** Report tables below the key figures. */
  children: React.ReactNode
  className?: string
}

export function ReportPage({
  title,
  hideHeader = false,
  subtitle,
  action,
  controls,
  figures,
  children,
  className,
}: ReportPageProps) {
  return (
    <section
      data-slot="report-page"
      className={cn(
        'flex w-full max-w-content flex-col gap-4 animate-page',
        className,
      )}
    >
      {!hideHeader && (title || subtitle || action) ? (
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-3">
            {title ? (
              <h2 className="text-2xl font-bold text-ink">{title}</h2>
            ) : null}
            {subtitle ? (
              <div className="text-sm text-ink-quiet">{subtitle}</div>
            ) : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </header>
      ) : null}

      {controls ? (
        <div className="flex flex-wrap items-center gap-3">{controls}</div>
      ) : null}

      {figures && figures.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {figures.map((fig) => (
            <div
              key={fig.label}
              className="flex flex-col gap-1 rounded-md border border-line bg-surface p-4"
            >
              <span className="text-sm font-semibold text-ink-quiet">
                {fig.label}
              </span>
              <span className="text-2xl font-bold tabular-nums text-ink">
                {fig.value}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-4">{children}</div>
    </section>
  )
}
