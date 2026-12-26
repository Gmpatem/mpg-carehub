import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface EmptyStateProps {
  /** Bold headline explaining there are no items yet. */
  title: string
  /** Guidance saying what to do next. */
  body: string
  /** Optional action button. */
  action?: React.ReactNode
  className?: string
}

export function EmptyState({
  title,
  body,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-start gap-2 rounded-md border border-line bg-surface p-6',
        className,
      )}
    >
      <p className="text-base font-bold text-ink">{title}</p>
      <p className="text-base text-ink-quiet">{body}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  )
}
