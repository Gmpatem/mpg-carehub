import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface HomePageProps {
  /** Main column holding 2 to 4 sections on surface. */
  children: React.ReactNode
  /** Right Rail pane ("Waiting for you" and "Happening now"), moves under main below 900 px. */
  rail: React.ReactNode
  className?: string
}

export function HomePage({ children, rail, className }: HomePageProps) {
  return (
    <section
      data-slot="home-page"
      className={cn(
        'flex min-h-0 w-full flex-1 flex-col overflow-y-auto bg-surface md:flex-row md:overflow-hidden animate-page',
        className,
      )}
    >
      <div className="min-w-0 flex-1 bg-surface px-4 py-4 md:min-h-0 md:overflow-y-auto md:px-7 md:py-5">
        <div className="flex w-full max-w-content flex-col gap-6">
          {children}
        </div>
      </div>
      {rail}
    </section>
  )
}
