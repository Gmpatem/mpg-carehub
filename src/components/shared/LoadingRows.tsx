import { cn } from '@/lib/cn'
import { Skeleton } from '@/components/ui/skeleton'

export interface LoadingRowsProps {
  /** Number of placeholder rows (Design section 5 specifies 4). */
  rows?: number
  /** Number of columns per placeholder row. */
  columns?: number
  className?: string
}

export function LoadingRows({
  rows = 4,
  columns = 4,
  className,
}: LoadingRowsProps) {
  return (
    <div
      aria-busy="true"
      data-slot="loading-rows"
      className={cn(
        'overflow-hidden rounded-md border border-line bg-surface',
        className,
      )}
    >
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div
          key={rowIndex}
          className="flex h-row items-center gap-4 border-b border-line-soft px-3 last:border-b-0"
        >
          {Array.from({ length: columns }).map((__, colIndex) => (
            <Skeleton key={colIndex} className="h-4 flex-1" />
          ))}
        </div>
      ))}
    </div>
  )
}
