import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** A report section, with an optional white panel for charts or compact summaries. */
export function OfficeSection({
  title,
  description,
  children,
  card = false,
  action,
  className,
}: {
  title?: string
  description?: string
  children: ReactNode
  card?: boolean
  action?: ReactNode
  className?: string
}) {
  return (
    <section
      data-slot={card ? 'section-card' : 'office-section'}
      className={cn(
        'flex min-w-0 flex-col gap-3',
        card && 'rounded-md border border-line bg-surface p-4',
        className,
      )}
    >
      {title || action ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-ink">{title}</h2>
          {action}
        </div>
      ) : null}
      {description ? (
        <p className="text-sm text-ink-quiet">{description}</p>
      ) : null}
      {children}
    </section>
  )
}
