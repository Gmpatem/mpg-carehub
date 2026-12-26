import type * as React from 'react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'

export type YesCardIconTone = 'ok' | 'warn' | 'bad' | 'info' | 'main'

export interface YesCardPriceChange {
  id: string
  name: string
  oldPrice: string
  newPrice: string
}

export interface YesCardProps {
  icon?: React.ReactNode
  iconTone?: YesCardIconTone
  /** What is being asked, shown in bold. */
  title: string
  /** Who asked and when, shown under the title. */
  meta: string
  /** Optional list of price changes shown under meta (max 6 visible unless expanded). */
  priceChanges?: readonly YesCardPriceChange[]
  seeAllLabel?: string
  onSeeAll?: () => void
  /** Primary positive action ("Yes" or "Keep") placed FIRST beside the question per DESIGN.md 1.16. */
  yesLabel: string
  onYes: () => void
  /** Secondary negative action ("No" or "Undo"). */
  noLabel: string
  onNo: () => void
  /** Use 48 px tall buttons (for Director home and phones). */
  large?: boolean
  disabled?: boolean
  loading?: boolean
  className?: string
}

const ICON_TONE: Record<YesCardIconTone, string> = {
  main: 'bg-main-soft text-main-dark',
  ok: 'bg-ok-bg text-ok-ink',
  warn: 'bg-warn-bg text-warn-ink',
  bad: 'bg-bad-bg text-bad-ink',
  info: 'bg-info-bg text-info-ink',
}

export function YesCard({
  icon,
  iconTone = 'main',
  title,
  meta,
  priceChanges,
  seeAllLabel,
  onSeeAll,
  yesLabel,
  onYes,
  noLabel,
  onNo,
  large = false,
  disabled = false,
  loading = false,
  className,
}: YesCardProps) {
  const hasMorePrices = Boolean(priceChanges && priceChanges.length > 6)
  const shownPrices = priceChanges ? priceChanges.slice(0, 6) : []

  return (
    <div
      data-slot="yes-card"
      className={cn(
        'flex flex-col gap-3 border-b border-line-soft py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {icon ? (
          <span
            aria-hidden
            className={cn(
              'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full [&>svg]:h-4 [&>svg]:w-4',
              ICON_TONE[iconTone],
            )}
          >
            {icon}
          </span>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="text-base font-bold text-ink">{title}</div>
          <div className="text-sm text-ink-quiet">{meta}</div>
          {shownPrices.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {shownPrices.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-baseline gap-2 text-ink"
                >
                  <span className="font-medium">{p.name}</span>
                  <span className="text-ink-quiet line-through tabular-nums">
                    {p.oldPrice}
                  </span>
                  <span className="font-bold tabular-nums">{p.newPrice}</span>
                </li>
              ))}
              {hasMorePrices && seeAllLabel && onSeeAll ? (
                <li>
                  <button
                    type="button"
                    onClick={onSeeAll}
                    className="text-sm font-semibold text-main-dark underline outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                  >
                    {seeAllLabel}
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>

      <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
        <Button
          type="button"
          variant="main"
          size={large ? 'lg' : 'default'}
          disabled={disabled}
          loading={loading}
          onClick={onYes}
          className="flex-1 sm:flex-none"
        >
          {yesLabel}
        </Button>
        <Button
          type="button"
          variant="other"
          size={large ? 'lg' : 'default'}
          disabled={disabled || loading}
          onClick={onNo}
          className="flex-1 sm:flex-none"
        >
          {noLabel}
        </Button>
      </div>
    </div>
  )
}
