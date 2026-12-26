import { cn } from '@/lib/cn'

export type SyncStateKind = 'online' | 'sending' | 'offline' | 'problem'

export interface SyncStatusProps {
  /** Current connection / sync state. */
  state: SyncStateKind
  /** Short primary label shown at all screen widths. */
  label: string
  /** Optional middle detail hidden below 1200 px ("Last sync 10:42" or "Saved on this computer."). */
  detail?: string
  /** Optional trailing text shown at all screen widths (e.g. "3 changes waiting"). */
  trailing?: string
  /** Opens sync details / Needs attention when pressed. */
  onClick?: () => void
  className?: string
}

const stateClasses: Record<SyncStateKind, string> = {
  online: 'text-ink',
  sending: 'text-main-dark',
  offline: 'text-warn-ink',
  problem: 'text-bad-ink',
}

export function SyncStatus({
  state,
  label,
  detail,
  trailing,
  onClick,
  className,
}: SyncStatusProps) {
  return (
    <button
      type="button"
      data-slot="sync-status"
      data-state={state}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-sm font-bold whitespace-nowrap outline-none hover:underline focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        stateClasses[state],
        className,
      )}
    >
      <span>{label}</span>
      {detail ? <span className="hidden lg:inline">{detail}</span> : null}
      {trailing ? <span>{trailing}</span> : null}
    </button>
  )
}
