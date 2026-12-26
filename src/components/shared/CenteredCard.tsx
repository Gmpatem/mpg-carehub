import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface CenteredCardProps {
  /** Card width: 400 px for login/code/PIN, 560 px for lock/computer setup. */
  width?: 'login' | 'dialog'
  /** Optional card heading rendered at 24 px bold. */
  title?: string
  children: React.ReactNode
  footer?: React.ReactNode
  className?: string
}

export function CenteredCard({
  width = 'login',
  title,
  children,
  footer,
  className,
}: CenteredCardProps) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-page p-6 animate-page">
      <div
        className={cn(
          'flex w-full flex-col gap-4 rounded-md border border-line bg-surface p-6',
          width === 'dialog' ? 'max-w-dialog' : 'max-w-login',
          className,
        )}
      >
        {title ? (
          <h1 className="text-2xl font-bold text-ink">{title}</h1>
        ) : null}
        {children}
      </div>
      {footer ? <p className="mt-4 text-sm text-ink-quiet">{footer}</p> : null}
    </main>
  )
}
