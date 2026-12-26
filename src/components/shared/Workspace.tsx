import type * as React from 'react'
import { cn } from '@/lib/cn'

export interface WorkspaceProps {
  children: React.ReactNode
  /** Fixed bar over all panels, such as search and filters. */
  head?: React.ReactNode
  /** Optional class override on the outer padded container. */
  className?: string
  /** Optional class override on the white card frame. */
  cardClassName?: string
  ariaLabel?: string
}

/**
 * Approved workspace shell: one white rounded card 18 px from the edges,
 * holding side-by-side WorkspacePanel columns separated by thin lines.
 */
export function Workspace({
  children,
  head,
  className,
  cardClassName,
  ariaLabel,
}: WorkspaceProps) {
  return (
    <div
      data-slot="workspace"
      aria-label={ariaLabel}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-page p-2 sm:p-3 lg:p-workspace-gap',
        className,
      )}
    >
      <div
        className={cn(
          'flex min-h-0 flex-1 overflow-hidden rounded-card border border-line bg-surface',
          head ? 'flex-col' : 'flex-row',
          cardClassName,
        )}
      >
        {head ? (
          <>
            <div className="shrink-0 border-b border-line px-4 py-4">
              {head}
            </div>
            <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
              {children}
            </div>
          </>
        ) : (
          children
        )}
      </div>
    </div>
  )
}

export interface WorkspacePanelProps {
  /** Fixed top section of the panel (title, search, tabs). */
  head?: React.ReactNode
  /** Fixed tools under the head, such as search and tabs. */
  bar?: React.ReactNode
  /** Scrolling body section (scrolls independently of sibling panels). */
  children: React.ReactNode
  /** Fixed bottom section of the panel (pager, totals, main action). */
  foot?: React.ReactNode
  /** Adds a thin right divider between sibling panels. */
  dividerRight?: boolean
  /** Width/flex classes supplied by the screen layout. */
  className?: string
  headClassName?: string
  bodyClassName?: string
  footClassName?: string
  ariaLabel?: string
  /** Optional scroll ref on the panel body so screens can restore scroll position. */
  bodyRef?: React.Ref<HTMLDivElement>
  onBodyScroll?: React.UIEventHandler<HTMLDivElement>
  /** Optional data-slot identifier for responsive panel styling. */
  slot?: string
}

export function WorkspacePanel({
  head,
  bar,
  children,
  foot,
  dividerRight = false,
  className,
  headClassName,
  bodyClassName,
  footClassName,
  ariaLabel,
  bodyRef,
  onBodyScroll,
  slot = 'workspace-panel',
}: WorkspacePanelProps) {
  return (
    <section
      data-slot={slot}
      aria-label={ariaLabel}
      className={cn(
        'flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface',
        dividerRight && 'border-r border-line',
        className,
      )}
    >
      {head ? (
        <div
          className={cn(
            'shrink-0 border-b border-line px-4 py-3',
            headClassName,
          )}
        >
          {head}
        </div>
      ) : null}
      {bar ? <div className="shrink-0">{bar}</div> : null}
      <div
        ref={bodyRef}
        onScroll={onBodyScroll}
        className={cn('min-h-0 flex-1 overflow-y-auto', bodyClassName)}
      >
        {children}
      </div>
      {foot ? (
        <div
          className={cn(
            'shrink-0 border-t border-line px-4 py-3',
            footClassName,
          )}
        >
          {foot}
        </div>
      ) : null}
    </section>
  )
}

/** Two halves of one panel, side by side from a small laptop up. */
export function WorkspaceSplit({
  left,
  right,
}: {
  left: React.ReactNode
  right: React.ReactNode
}) {
  return (
    <div className="flex flex-col border-b border-line lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">{left}</div>
      <div className="flex min-w-0 flex-col gap-4 border-t border-line p-5 lg:w-1/3 lg:border-t-0 lg:border-l">
        {right}
      </div>
    </div>
  )
}
