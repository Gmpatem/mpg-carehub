import { Bell } from 'lucide-react'
import { cn } from '@/lib/cn'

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
  const hasUnread = unreadCount > 0
  const label = hasUnread ? `${ariaLabel} (${unreadCount})` : ariaLabel

  return (
    <button
      type="button"
      data-slot="notification-bell"
      aria-label={label}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onClick}
      className={cn(
        'relative flex h-bell-btn w-bell-btn shrink-0 items-center justify-center rounded-md border border-line bg-surface text-ink transition-colors duration-[var(--time-press)] outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        open && 'border-main-chosen-line bg-main-chosen-bg text-main-dark',
        className,
      )}
    >
      <Bell className="h-4 w-4" aria-hidden />
      {hasUnread ? (
        <span
          aria-hidden
          className="absolute top-2 right-2 size-2 rounded-full bg-danger ring-2 ring-surface"
        />
      ) : null}
    </button>
  )
}
