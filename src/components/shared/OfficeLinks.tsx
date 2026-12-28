import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'
import type { ReactNode } from 'react'

export function OfficeLinks({
  title,
  items,
  horizontal = false,
}: {
  title: string
  horizontal?: boolean
  items: readonly {
    id: string
    label: string
    value: ReactNode
    onOpen: () => void
  }[]
}) {
  return (
    <section className="flex min-w-0 flex-col rounded-md border border-line bg-surface p-5">
      <h2 className="mb-3 text-lg font-bold text-ink">{title}</h2>
      <div
        className={cn(
          horizontal && 'grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4',
        )}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onOpen}
            className={cn(
              'flex min-h-12 items-center gap-3 border-b border-line py-3 text-left outline-none last:border-0 hover:bg-page focus-visible:ring-2 focus-visible:ring-focus',
              horizontal && 'rounded-md border px-3 last:border',
            )}
          >
            <span className="flex-1 text-sm font-semibold text-ink">
              {item.label}
            </span>
            <span className="font-bold tabular-nums text-main-dark">
              {item.value}
            </span>
            <ChevronRight aria-hidden className="h-4 w-4 text-main" />
          </button>
        ))}
      </div>
    </section>
  )
}
