import { Bell } from 'lucide-react'
import { cn } from 'cn'

export interface NotificationBellProps {
  unreadCount: number
  open?: boolean
  onClick: () => void
  ariaLabel: string
  className?: string
}

export function NotificationBell({
  unreadCount,
  open = false,
  onClick,
  ariaLabel,
  className,
}: NotificationBellProps) {
  const showBadge = unreadCount > 0
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount)

  return (
    <button
      type="button"
      data-slot="notification-bell"
      aria-label={ariaLabel}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onClick}
      className={cn(
        'relative flex h-control-sm w-control-sm shrink-0 items-center justify-center rounded-md text-ink transition-colors duration-[var(--time-press)] outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        open && 'bg-main-soft text-main-dark',
        className,
      )}
    >
      <Bell className="h-5 w-5" aria-hidden />
      {showBadge ? (
        <span className="absolute -top-0.5 -right-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1 py-0.5 text-xs font-bold text-on-main tabular-nums">
          {badgeText}
        </span>
      ) : null}
    </button>
  )
}
