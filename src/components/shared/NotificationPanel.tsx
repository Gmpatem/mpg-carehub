import { useEffect } from 'react'
import type * as React from 'react'
import {
  AlertTriangle,
  Bell,
  FileCheck2,
  Package,
  Pill,
  Tag,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'

export type NotificationIconName =
  | 'package'
  | 'pill'
  | 'alert'
  | 'wallet'
  | 'tag'
  | 'user-plus'
  | 'file-check'
  | 'bell'

export function NotificationIcon({ name }: { name: NotificationIconName }) {
  switch (name) {
    case 'package':
      return <Package className="h-4 w-4" aria-hidden />
    case 'pill':
      return <Pill className="h-4 w-4" aria-hidden />
    case 'alert':
      return <AlertTriangle className="h-4 w-4" aria-hidden />
    case 'wallet':
      return <Wallet className="h-4 w-4" aria-hidden />
    case 'tag':
      return <Tag className="h-4 w-4" aria-hidden />
    case 'user-plus':
      return <UserPlus className="h-4 w-4" aria-hidden />
    case 'file-check':
      return <FileCheck2 className="h-4 w-4" aria-hidden />
    default:
      return <Bell className="h-4 w-4" aria-hidden />
  }
}

export type NotificationIconTone = 'ok' | 'warn' | 'bad' | 'info' | 'main'

export interface NotificationPanelLine {
  id: string
  icon?: React.ReactNode
  iconTone?: NotificationIconTone
  title: string
  detail: string
  time: string
  unread?: boolean
  done?: boolean
  actionLabel?: string
  onAction?: () => void
  onOpen?: () => void
}

export interface NotificationPanelGroup {
  id: string
  label: string
  items: readonly NotificationPanelLine[]
}

export interface NotificationPanelProps {
  open: boolean
  title: string
  markAllLabel: string
  closeLabel: string
  onMarkAllRead: () => void
  onClose: () => void
  /** Optional offline notice displayed at the top of the panel. */
  offlineTitle?: string
  offlineBody?: string
  /** Grouped notification lines (Today, Earlier). */
  groups: readonly NotificationPanelGroup[]
  emptyText: string
  hasUnread?: boolean
  className?: string
}

const ICON_BG: Record<NotificationIconTone, string> = {
  main: 'bg-main-soft text-main-dark',
  ok: 'bg-ok-bg text-ok-ink',
  warn: 'bg-warn-bg text-warn-ink',
  bad: 'bg-bad-bg text-bad-ink',
  info: 'bg-info-bg text-info-ink',
}

export function NotificationPanel({
  open,
  title,
  markAllLabel,
  closeLabel,
  onMarkAllRead,
  onClose,
  offlineTitle,
  offlineBody,
  groups,
  emptyText,
  hasUnread = false,
  className,
}: NotificationPanelProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const hasAny = groups.some((g) => g.items.length > 0)

  return (
    <>
      <div
        aria-hidden
        onClick={onClose}
        className="fixed inset-0 z-30 bg-transparent"
      />
      <div
        role="dialog"
        aria-label={title}
        data-slot="notification-panel"
        className={cn(
          'fixed top-header right-3 left-3 z-40 mt-1 flex max-h-bell-h flex-col overflow-hidden rounded-card border border-line bg-surface shadow-lg animate-dialog sm:right-4 sm:left-auto sm:w-bell-w',
          className,
        )}
      >
        <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-item font-semibold text-ink">{title}</h2>
          <div className="flex items-center gap-1.5">
            {hasUnread ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onMarkAllRead}
              >
                {markAllLabel}
              </Button>
            ) : null}
            <button
              type="button"
              aria-label={closeLabel}
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md text-ink-quiet outline-none hover:bg-page hover:text-ink focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </header>

        {offlineTitle ? (
          <div className="shrink-0 border-b border-warn-area-line bg-warn-area-bg px-4 py-2 text-table text-warn-ink">
            <div className="font-semibold">{offlineTitle}</div>
            {offlineBody ? <div>{offlineBody}</div> : null}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!hasAny ? (
            <div className="px-6 py-8 text-center text-table text-ink-quiet">
              {emptyText}
            </div>
          ) : (
            groups.map((group) => {
              if (group.items.length === 0) return null
              return (
                <div key={group.id} className="flex flex-col">
                  <div className="border-b border-line-soft bg-line-soft px-4 py-1.5 text-label font-semibold text-ink-quiet">
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const tone = item.iconTone ?? 'info'
                    return (
                      <div
                        key={item.id}
                        onClick={() => item.onOpen?.()}
                        className={cn(
                          'flex items-start gap-2.5 border-b border-line-soft px-4 py-2.5 text-left transition-colors duration-[var(--time-press)]',
                          item.unread && !item.done
                            ? 'bg-main-area-bg'
                            : 'bg-surface',
                          item.onOpen && 'cursor-pointer hover:bg-page',
                        )}
                      >
                        {item.icon ? (
                          <span
                            aria-hidden
                            className={cn(
                              'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full [&>svg]:h-3.5 [&>svg]:w-3.5',
                              ICON_BG[item.done ? 'info' : tone],
                            )}
                          >
                            {item.icon}
                          </span>
                        ) : null}
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={cn(
                                'min-w-0 flex-1 text-table text-ink',
                                item.unread && !item.done
                                  ? 'font-semibold'
                                  : 'font-medium',
                              )}
                            >
                              {item.title}
                            </span>
                            <span className="shrink-0 text-label text-ink-quiet tabular-nums">
                              {item.time}
                            </span>
                          </div>
                          <span className="text-label text-ink-quiet">
                            {item.detail}
                          </span>
                          {!item.done && item.actionLabel && item.onAction ? (
                            <div className="pt-1">
                              <Button
                                type="button"
                                variant="other"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  item.onAction?.()
                                }}
                              >
                                {item.actionLabel}
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })
          )}
        </div>
      </div>
    </>
  )
}
