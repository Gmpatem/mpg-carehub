import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface ActionBarProps {
  /** One short line of help or summary on the left. */
  help?: React.ReactNode
  /** Action buttons aligned right, main button last. */
  actions?: React.ReactNode
  className?: string
}

export function ActionBar({ help, actions, className }: ActionBarProps) {
  return (
    <div
      data-slot="action-bar"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 md:px-7',
        className,
      )}
    >
      <div className="min-w-0 text-sm text-ink-quiet">{help}</div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {actions}
      </div>
    </div>
  )
}
