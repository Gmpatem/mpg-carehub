import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface PagerProps {
  /** Translated summary e.g. "6 of 18 bills" or "1–6 of 18". */
  summary: string
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  prevLabel: string
  nextLabel: string
  className?: string
}

export function Pager({
  summary,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
  className,
}: PagerProps) {
  return (
    <div
      data-slot="pager"
      className={cn('flex items-center justify-between gap-2', className)}
    >
      <span className="truncate text-label text-ink-quiet tabular-nums">
        {summary}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={prevLabel}
          disabled={!hasPrev}
          onClick={onPrev}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-ink outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label={nextLabel}
          disabled={!hasNext}
          onClick={onNext}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-ink outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-disabled-bg disabled:text-disabled-ink"
        >
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}
