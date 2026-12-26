import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface ErrorStateProps {
  /** Bold summary of what happened. */
  title: string
  /** Plain next step without technical codes. */
  body: string
  /** Optional retry or back action button. */
  action?: React.ReactNode
  className?: string
}

export function ErrorState({
  title,
  body,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      data-slot="error-state"
      className={cn(
        'flex flex-col items-start gap-2 rounded-md border border-danger/30 bg-bad-bg p-6 text-bad-ink',
        className,
      )}
    >
      <p className="text-base font-bold">{title}</p>
      <p className="text-base">{body}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  )
}
