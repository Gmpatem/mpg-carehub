import type * as React from 'react'
import { cn } from '@/lib/cn'

export type ToneAreaTone = 'main' | 'ok' | 'warn' | 'debt' | 'bad' | 'info'

export interface ToneAreaProps {
  tone?: ToneAreaTone
  /** Optional small label above the value (12-13 px). */
  label?: React.ReactNode
  /** Main body or numeric display. */
  children: React.ReactNode
  /** Compact height for short screens (< 760 px tall). */
  compact?: boolean
  className?: string
}

const TONE_CLASSES: Record<ToneAreaTone, string> = {
  main: 'border-main-chosen-line bg-main-area-bg text-ink',
  ok: 'border-ok-area-line bg-ok-area-bg text-ok-area-ink',
  warn: 'border-warn-area-line bg-warn-area-bg text-warn-ink',
  debt: 'border-debt-line bg-debt-bg text-debt-ink',
  bad: 'border-bad-line bg-bad-bg text-bad-ink',
  info: 'border-line bg-info-bg text-info-ink',
}

export function ToneArea({
  tone = 'main',
  label,
  children,
  compact = false,
  className,
}: ToneAreaProps) {
  return (
    <div
      data-slot="tone-area"
      data-tone={tone}
      className={cn(
        'rounded-md border',
        compact ? 'px-4 py-2.5' : 'px-4 py-3.5',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {label ? (
        <div
          className={cn(
            'mb-1.5 text-table font-semibold',
            tone === 'main' && 'text-ink-quiet',
          )}
        >
          {label}
        </div>
      ) : null}
      {children}
    </div>
  )
}
