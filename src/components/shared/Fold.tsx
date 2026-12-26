import { useState } from 'react'
import type * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface FoldProps {
  title: string
  /** Small picture before the title. */
  icon?: React.ReactNode
  /** Quiet count beside the title. */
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
  icon,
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
      className={cn('border-t border-line', className)}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={toggle}
        className="flex min-h-fold w-full items-center gap-2 text-left text-table font-semibold text-main-dark outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-[-2px]"
      >
        {icon}
        <span className="truncate">{title}</span>
        {summary ? (
          <span className="ml-3 shrink-0 font-normal text-ink-quiet tabular-nums">
            {summary}
          </span>
        ) : null}
        <ChevronDown
          className={cn(
            'mr-1 ml-auto h-4 w-4 shrink-0 text-ink-quiet',
            isOpen && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {isOpen ? (
        <div className={cn('pb-3', contentClassName)}>{children}</div>
      ) : null}
    </div>
  )
}
