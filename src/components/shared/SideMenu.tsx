import type * as React from 'react'
import { ChevronDown, ChevronRight, LogOut } from 'lucide-react'
import { cn } from '@/lib/cn'

export interface SideMenuItem {
  id: string
  label: string
  icon?: React.ReactNode
  /** Number of waiting items shown in the badge (not notifications). */
  badge?: number
  active?: boolean
  onSelect: () => void
  /** Optional href so items behave as accessible links / preserve middle-click. */
  href?: string
}

export interface SideMenuGroup {
  id: string
  label: string
  items: readonly SideMenuItem[]
  collapsed?: boolean
  onToggle?: () => void
}

export type SideMenuEntry =
  { kind: 'item'; item: SideMenuItem } | { kind: 'group'; group: SideMenuGroup }

export interface SideMenuProps {
  /** Hospital mark shown at the top of the dark menu. */
  brand: React.ReactNode
  /** Flat items and collapsible groups in display order. */
  entries: readonly SideMenuEntry[]
  /** Accessible label for the navigation landmark. */
  ariaLabel: string
  /** Connection line state shown at the bottom. */
  connectionLabel: string
  /** Optional second line shown quietly under connectionLabel (e.g. "Last sync 10:42"). */
  connectionSubLabel?: string
  connectionOk: boolean
  onConnectionClick: () => void
  /** Person button shown at the bottom. */
  personInitials: string
  personName: string
  personDetail: string
  onPersonClick: () => void
  /** Sign out button label and handler (locks to names page). */
  signOutLabel: string
  onSignOut: () => void
  /** Optional close button shown on mobile drawer. */
  onCloseMobile?: () => void
  closeMobileLabel?: string
  className?: string
}

function MenuRow({
  item,
  frontline = false,
}: {
  item: SideMenuItem
  frontline?: boolean
}) {
  const showBadge = typeof item.badge === 'number' && item.badge > 0
  const classes = cn(
    'relative flex w-full items-center gap-2.5 overflow-hidden rounded-md px-3 text-left text-item transition-colors duration-[var(--time-press)] outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
    frontline ? 'min-h-menu-frontline' : 'min-h-menu-item px-2.5 text-sm',
    item.active
      ? 'bg-surface font-semibold text-main-dark'
      : 'font-medium text-main-soft hover:bg-surface/10',
  )
  const content = (
    <>
      {item.active ? (
        <span
          aria-hidden
          className="absolute inset-y-2 left-0 w-active-bar rounded-r-sm bg-main"
        />
      ) : null}
      {item.icon ? (
        <span className="flex h-5 w-5 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">
          {item.icon}
        </span>
      ) : null}
      <span data-side-part="label" className="min-w-0 flex-1 truncate">
        {item.label}
      </span>
      {showBadge ? (
        <span
          data-side-part="badge"
          className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-badge px-1.5 py-0.5 text-label font-bold text-badge-ink tabular-nums"
        >
          {item.badge! > 99 ? '99+' : item.badge}
        </span>
      ) : null}
    </>
  )
  if (item.href) {
    return (
      <a
        data-side-part="row"
        href={item.href}
        aria-current={item.active ? 'page' : undefined}
        onClick={(e) => {
          if (
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey ||
            e.button !== 0
          )
            return
          e.preventDefault()
          item.onSelect()
        }}
        className={classes}
      >
        {content}
      </a>
    )
  }
  return (
    <button
      data-side-part="row"
      type="button"
      aria-current={item.active ? 'page' : undefined}
      onClick={item.onSelect}
      className={classes}
    >
      {content}
    </button>
  )
}

export function SideMenu({
  brand,
  entries,
  ariaLabel,
  connectionLabel,
  connectionSubLabel,
  connectionOk,
  onConnectionClick,
  personInitials,
  personName,
  personDetail,
  onPersonClick,
  signOutLabel,
  onSignOut,
  className,
}: SideMenuProps) {
  const isFrontlineMenu = entries.every((entry) => entry.kind === 'item')
  return (
    <aside
      data-slot="side-menu"
      className={cn(
        'flex h-full w-menu shrink-0 flex-col bg-side text-main-soft',
        className,
      )}
    >
      <div data-side-part="brand" className="shrink-0 px-3 pt-4 pb-3">
        {brand}
      </div>

      <nav
        data-side-part="nav"
        aria-label={ariaLabel}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 py-1.5"
      >
        {entries.map((entry) => {
          if (entry.kind === 'item') {
            return (
              <MenuRow
                key={entry.item.id}
                item={entry.item}
                frontline={isFrontlineMenu}
              />
            )
          }
          const { group } = entry
          const hasActive = group.items.some((i) => i.active)
          const collapsed = Boolean(group.collapsed) && !hasActive
          const sumBadge = group.items.reduce(
            (sum, i) => sum + (i.badge && i.badge > 0 ? i.badge : 0),
            0,
          )
          return (
            <div key={group.id} className="mt-2 flex flex-col gap-0.5">
              <button
                type="button"
                aria-expanded={!collapsed}
                onClick={group.onToggle}
                className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-label font-semibold text-main-soft/80 outline-none hover:bg-surface/10 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
              >
                <span className="min-w-0 flex-1 truncate">{group.label}</span>
                {collapsed && sumBadge > 0 ? (
                  <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-badge px-1.5 py-0.5 text-label font-bold text-badge-ink tabular-nums">
                    {sumBadge > 99 ? '99+' : sumBadge}
                  </span>
                ) : null}
                {collapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                )}
              </button>
              {!collapsed ? (
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => (
                    <MenuRow key={item.id} item={item} />
                  ))}
                </div>
              ) : null}
            </div>
          )
        })}
      </nav>

      <div
        data-side-part="footer"
        className="flex shrink-0 flex-col gap-2.5 border-t border-surface/15 px-3 pt-3 pb-3.5"
      >
        <button
          data-side-part="footer-btn"
          type="button"
          onClick={onConnectionClick}
          className="flex w-full items-start gap-2 rounded-md px-1 py-1 text-left text-label text-main-soft outline-none hover:bg-surface/10 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
        >
          <span
            aria-hidden
            className={cn(
              'mt-1 h-2.5 w-2.5 shrink-0 rounded-full',
              connectionOk ? 'bg-online' : 'bg-badge',
            )}
          />
          <span
            data-side-part="footer-text"
            className="flex min-w-0 flex-1 flex-col"
          >
            <span className="truncate font-semibold text-surface">
              {connectionLabel}
            </span>
            {connectionSubLabel ? (
              <span className="truncate text-label text-main-soft/85 tabular-nums">
                {connectionSubLabel}
              </span>
            ) : null}
          </span>
        </button>

        <button
          data-side-part="footer-btn"
          type="button"
          onClick={onPersonClick}
          className="flex w-full items-center gap-2.5 rounded-md px-1 py-1 text-left outline-none hover:bg-surface/10 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-main-soft text-label font-bold text-main-dark">
            {personInitials}
          </span>
          <span
            data-side-part="footer-text"
            className="flex min-w-0 flex-1 flex-col"
          >
            <span className="truncate text-item font-semibold text-surface">
              {personName}
            </span>
            <span className="truncate text-label text-main-soft/85">
              {personDetail}
            </span>
          </span>
        </button>

        <button
          data-side-part="footer-btn"
          type="button"
          onClick={onSignOut}
          className="flex min-h-control-sm w-full items-center justify-center gap-2 rounded-md border border-main-soft/35 bg-transparent px-3 text-item font-semibold text-surface transition-colors duration-[var(--time-press)] outline-none hover:bg-surface/10 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden />
          <span data-side-part="footer-text" className="truncate">
            {signOutLabel}
          </span>
        </button>
      </div>
    </aside>
  )
}
