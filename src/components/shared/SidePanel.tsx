import type * as React from 'react'
import { cn } from '@/lib/cn'
import { Status, type StatusTone } from '@/components/shared/Status'

export interface SidePanelFact {
  label: string
  value: React.ReactNode
}

export interface SidePanelProps {
  /** Panel heading. */
  title: string
  /** Optional status label beside the title. */
  status?: { tone: StatusTone; label: string }
  /** Fact rows shown at 18 px above the strong rule. */
  facts?: readonly SidePanelFact[]
  /** Large headline amount (40 px). */
  amountLabel?: string
  amountValue?: React.ReactNode
  /** Optional older debt line in warn-ink (never added to this bill's balance). */
  olderDebt?: string
  /** Optional notices or warnings shown above the buttons. */
  warnings?: React.ReactNode
  /** Optional custom content inside the panel (e.g., live preview). */
  children?: React.ReactNode
  /** Primary large button and up to two other buttons at the bottom. */
  actions: React.ReactNode
  className?: string
}

export function SidePanel({
  title,
  status,
  facts,
  amountLabel,
  amountValue,
  olderDebt,
  warnings,
  children,
  actions,
  className,
}: SidePanelProps) {
  return (
    <aside
      data-slot="side-panel"
      className={cn(
        'flex h-full w-full shrink-0 flex-col gap-4 border-t border-line bg-page p-4 md:w-panel md:border-t-0 md:border-l',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink">{title}</h2>
        {status ? <Status tone={status.tone} label={status.label} /> : null}
      </div>

      {facts && facts.length > 0 ? (
        <dl className="flex flex-col gap-2">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex items-baseline justify-between gap-2 text-lg"
            >
              <dt className="text-ink-quiet">{fact.label}</dt>
              <dd className="font-semibold tabular-nums text-ink">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {amountValue !== undefined ? (
        <div className="flex flex-col gap-1 border-t border-line-strong pt-3">
          {amountLabel ? (
            <span className="text-sm font-semibold text-ink-quiet">
              {amountLabel}
            </span>
          ) : null}
          <div className="text-4xl font-bold tabular-nums text-ink">
            {amountValue}
          </div>
          {olderDebt ? (
            <p className="text-sm font-bold text-warn-ink">{olderDebt}</p>
          ) : null}
        </div>
      ) : null}

      {children}

      {warnings ? <div className="flex flex-col gap-2">{warnings}</div> : null}

      <div className="mt-auto flex flex-col gap-2 pt-2 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:border-t max-sm:border-line max-sm:bg-surface max-sm:px-4 max-sm:py-3">
        {actions}
      </div>
    </aside>
  )
}
