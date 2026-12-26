import { useState } from 'react'
import type * as React from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface FoldProps {
  title: string
  /** Optional quiet summary or count aligned right before the chevron. */
  summary?: React.ReactNode
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: React.ReactNode
  className?: string
  contentClassName?: string
}

export function Fold({
  title,
  summary,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
  contentClassName,
}: FoldProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const isOpen = controlledOpen ?? uncontrolledOpen

  const toggle = () => {
    const next = !isOpen
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  return (
    <div
      data-slot="fold"
      data-open={isOpen ? 'true' : 'false'}
      className={cn('border-t border-line-soft', className)}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={toggle}
        className="flex min-h-control w-full items-center justify-between gap-2 px-1 py-2 text-left text-table font-semibold text-ink outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-[-2px]"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {isOpen ? (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-ink-quiet"
              aria-hidden
            />
          ) : (
            <ChevronRight
              className="h-4 w-4 shrink-0 text-ink-quiet"
              aria-hidden
            />
          )}
          <span className="truncate">{title}</span>
        </span>
        {summary ? (
          <span className="shrink-0 text-label font-normal text-ink-quiet tabular-nums">
            {summary}
          </span>
        ) : null}
      </button>
      {isOpen ? (
        <div className={cn('pb-3', contentClassName)}>{children}</div>
      ) : null}
    </div>
  )
}
