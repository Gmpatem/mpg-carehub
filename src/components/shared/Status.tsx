import { cn } from 'cn'

export type StatusTone = 'ok' | 'warn' | 'bad' | 'info'

export interface StatusProps {
  /** Semantic tone that picks background and ink tokens. */
  tone: StatusTone
  /** Visible status word (always shown). */
  label: string
  className?: string
}

const toneClasses: Record<StatusTone, string> = {
  ok: 'bg-ok-bg text-ok-ink',
  warn: 'bg-warn-bg text-warn-ink',
  bad: 'bg-bad-bg text-bad-ink',
  info: 'bg-info-bg text-info-ink',
}

export function Status({ tone, label, className }: StatusProps) {
  return (
    <span
      data-slot="status"
      data-tone={tone}
      className={cn(
        'inline-flex items-center rounded-sm px-2 py-0.5 text-sm font-bold whitespace-nowrap',
        toneClasses[tone],
        className,
      )}
    >
      {label}
    </span>
  )
}
