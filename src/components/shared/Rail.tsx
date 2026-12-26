import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface RailProps {
  children: React.ReactNode
  className?: string
}

export function Rail({ children, className }: RailProps) {
  return (
    <aside
      data-slot="rail"
      className={cn(
        'flex w-full shrink-0 flex-col gap-4 border-t border-line bg-page p-4 md:w-panel md:overflow-y-auto md:border-t-0 md:border-l',
        className,
      )}
    >
      {children}
    </aside>
  )
}

export interface RailSectionProps {
  title: string
  children: React.ReactNode
  className?: string
}

export function RailSection({ title, children, className }: RailSectionProps) {
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <h2 className="text-sm font-bold text-ink">{title}</h2>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  )
}

export interface RailCardProps {
  icon?: React.ReactNode
  title: string
  subtitle?: string
  badge?: number
  onClick?: () => void
  className?: string
}

export function RailCard({
  icon,
  title,
  subtitle,
  badge,
  onClick,
  className,
}: RailCardProps) {
  const showBadge = typeof badge === 'number' && badge > 0
  const classes = cn(
    'flex w-full items-center gap-3 rounded-md border border-line bg-surface px-3 py-2.5 text-left transition-colors duration-[var(--time-press)] outline-none',
    onClick &&
      'hover:bg-main-soft focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
    className,
  )
  const inner = (
    <>
      {icon ? (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-quiet [&>svg]:h-4 [&>svg]:w-4">
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-ink">{title}</span>
        {subtitle ? (
          <span className="truncate text-xs text-ink-quiet">{subtitle}</span>
        ) : null}
      </span>
      {showBadge ? (
        <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-badge px-1.5 py-0.5 text-xs font-bold text-badge-ink tabular-nums">
          {badge! > 99 ? '99+' : badge}
        </span>
      ) : null}
    </>
  )
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={classes}>
        {inner}
      </button>
    )
  }
  return <div className={classes}>{inner}</div>
}
