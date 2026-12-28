import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export function OfficeFigures({
  items,
}: {
  items: readonly {
    id: string
    label: string
    value: ReactNode
    detail?: string
    accent?: boolean
  }[]
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-3',
        items.length > 1 && 'sm:grid-cols-2',
        items.length === 3
          ? 'lg:grid-cols-3'
          : items.length > 3 && 'lg:grid-cols-4',
      )}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className="flex min-w-0 flex-col gap-1 rounded-md border border-line bg-surface px-4 py-3"
        >
          <span className="text-sm font-semibold text-ink-quiet">
            {item.label}
          </span>
          <span
            className={cn(
              'text-2xl font-bold tabular-nums',
              item.accent ? 'text-main-dark' : 'text-ink',
            )}
          >
            {item.value}
          </span>
          {item.detail ? (
            <span className="mt-2 text-sm text-ink-quiet">{item.detail}</span>
          ) : null}
        </div>
      ))}
    </div>
  )
}
