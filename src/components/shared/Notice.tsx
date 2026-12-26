import type * as React from 'react'
import { cn } from '@/lib/cn'

export type NoticeTone = 'ok' | 'warn' | 'bad' | 'info'

export interface NoticeProps {
  /** Semantic tone of the notice banner. */
  tone: NoticeTone
  /** Bold first line explaining what happened. */
  title: string
  /** Optional second line saying what to do next. */
  body?: string
  /** Optional action control rendered on the right. */
  action?: React.ReactNode
  className?: string
}

const toneClasses: Record<NoticeTone, string> = {
  ok: 'bg-ok-bg text-ok-ink border-ok-ink/20',
  warn: 'bg-warn-bg text-warn-ink border-warn-ink/20',
  bad: 'bg-bad-bg text-bad-ink border-bad-ink/20',
  info: 'bg-info-bg text-info-ink border-line',
}

export function Notice({ tone, title, body, action, className }: NoticeProps) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      data-slot="notice"
      data-tone={tone}
      className={cn(
        'flex max-w-scan-w flex-wrap items-center justify-between gap-3 rounded-md border p-3',
        toneClasses[tone],
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <p className="text-base font-bold">{title}</p>
        {body ? <p className="text-base">{body}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}
