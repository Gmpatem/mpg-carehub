import { cn } from '@/lib/cn'

export type StatusTone =
  | 'ok'
  | 'warn'
  | 'bad'
  | 'info'
  | 'debt'
  | 'unpaid'
  | 'disabled'
  | 'neutral'
  | 'main'

export interface StatusProps {
  /** Semantic tone that picks background and ink tokens. */
  tone: StatusTone
  /** Visible status word (always shown). */
  label: string
  /** Fills its column, so labels under each other are equally wide. */
  wide?: boolean
  className?: string
}

const toneClasses: Record<StatusTone, string> = {
  ok: 'bg-ok-bg text-ok-ink',
  warn: 'bg-warn-bg text-warn-ink',
  bad: 'bg-bad-bg text-bad-ink',
  info: 'bg-info-bg text-info-ink',
  debt: 'bg-debt-bg text-debt-ink',
  unpaid: 'bg-unpaid-bg text-unpaid-ink',
  disabled: 'bg-disabled-bg text-disabled-ink',
  neutral: 'bg-disabled-bg text-ink-menu',
  main: 'bg-main-soft text-main-dark',
}

export function Status({ tone, label, wide = false, className }: StatusProps) {
  return (
    <span
      data-slot="status"
      data-tone={tone}
      className={cn(
        'inline-flex items-center rounded-label px-2 py-0.5 text-label font-semibold whitespace-nowrap',
        wide && 'w-full justify-center py-1.5',
        toneClasses[tone],
        className,
      )}
    >
      {label}
    </span>
  )
}
