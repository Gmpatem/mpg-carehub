import type * as React from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import {
  SharedIcon,
  WsTextInput,
  type SharedIconName,
  type ToneTextVariant,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/cn'

/** Quiet label over a bold figure: the money of a bill, the counts of a shift. */
export function WsFigure({
  label,
  value,
  tone = 'ink',
  size = 'section',
  align = 'left',
}: {
  label: string
  value: React.ReactNode
  tone?: ToneTextVariant
  /** 'cash' is the large figure of a strip with counts. */
  size?: 'section' | 'cash'
  align?: 'left' | 'right'
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1',
        align === 'right' && 'items-end',
      )}
    >
      <WsText tone="quiet">{label}</WsText>
      <WsText size={size} weight="bold" tone={tone} numeric>
        {value}
      </WsText>
    </div>
  )
}

/** Grey strip with a few large counts beside each other and one button. */
export function WsFigureStrip({
  children,
  action,
}: {
  children: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-md border border-line bg-page px-5 py-3.5">
      <div className="grid w-full min-w-0 grid-cols-3 divide-x divide-line md:flex md:w-auto md:flex-1 md:flex-wrap md:gap-y-3 [&>*]:justify-between [&>*]:px-3 md:[&>*]:min-w-32 md:[&>*]:flex-1 md:[&>*]:px-6 [&>*:first-child]:pl-0">
        {children}
      </div>
      {action}
    </div>
  )
}

const NOTE_TONE = {
  main: 'border-main-chosen-line bg-main-area-bg text-main-dark',
  ok: 'border-ok-area-line bg-ok-area-bg text-ok-area-ink',
  warn: 'border-warn-area-line bg-warn-area-bg text-warn-ink',
  bad: 'border-bad-line bg-bad-bg text-bad-ink',
}

/** One line with an icon that says what is going on, over the full width. */
export function WsNoteBar({
  tone,
  icon,
  children,
  action,
  plain = false,
  live = false,
}: {
  tone: keyof typeof NOTE_TONE
  icon: SharedIconName
  children: React.ReactNode
  /** Links or buttons at the end of the line. */
  action?: React.ReactNode
  /** Ordinary letters, for a hint that is always there. */
  plain?: boolean
  /** Read out when it appears. */
  live?: boolean
}) {
  return (
    <div
      role={live ? 'status' : undefined}
      className={cn(
        'flex min-h-12 shrink-0 items-center gap-3 rounded-md border px-4 py-2 text-table font-semibold',
        plain && 'gap-2.5 text-item font-normal',
        NOTE_TONE[tone],
      )}
    >
      <SharedIcon name={icon} className="h-5 w-5" />
      <span className="min-w-0">{children}</span>
      {action ? (
        <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-3">
          {action}
        </span>
      ) : null}
    </div>
  )
}

/** The date in words; the calendar of the computer opens on a click. */
export function WsDateButton({
  value,
  text,
  ariaLabel,
  max,
  field = false,
  onChange,
}: {
  /** yyyy-mm-dd */
  value: string
  text: string
  ariaLabel: string
  max?: string
  /** Looks like the fields beside it. */
  field?: boolean
  onChange: (value: string) => void
}) {
  return (
    <span
      className={cn(
        'relative inline-flex h-control-sm shrink-0 items-center gap-3 rounded-md border border-field-edge bg-surface px-3 text-table font-semibold text-ink focus-within:border-main focus-within:ring-2 focus-within:ring-field-ring',
        field && 'h-control w-full text-item font-normal',
      )}
    >
      <span className="tabular-nums">{text}</span>
      {field ? null : (
        <ChevronDown className="h-4 w-4 text-ink-quiet" aria-hidden />
      )}
      <input
        type="date"
        aria-label={ariaLabel}
        value={value}
        max={max}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value)
        }}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker()
          } catch {
            // An old browser: the field still takes the typed date.
          }
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </span>
  )
}

/** A time to type, with the last hours to choose from beside it. */
export function WsTimeChoice({
  value,
  ariaLabel,
  choicesLabel,
  choices,
  onChange,
}: {
  value: string
  ariaLabel: string
  choicesLabel: string
  choices: readonly string[]
  onChange: (value: string) => void
}) {
  return (
    <span className="relative inline-flex w-28 shrink-0 items-center">
      <WsTextInput
        type="time"
        ariaLabel={ariaLabel}
        value={value}
        onChange={onChange}
        className="h-control-sm pr-9 text-table font-semibold tabular-nums"
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={choicesLabel}
            className="absolute right-0 flex h-full w-9 items-center justify-center rounded-md text-ink-quiet outline-none hover:text-ink focus-visible:outline-3 focus-visible:outline-focus"
          >
            <ChevronDown className="h-4 w-4" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {choices.map((time) => (
            <DropdownMenuItem key={time} onSelect={() => onChange(time)}>
              {time}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

export function WsCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="inline-flex shrink-0 cursor-pointer items-center gap-2.5 text-table text-ink">
      <span>{label}</span>
      <Checkbox
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
    </label>
  )
}

/** Plus at the end of a product row; a check once it is chosen. */
export function WsAddButton({
  label,
  added,
  onClick,
}: {
  label: string
  added: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={added}
      onClick={onClick}
      className={cn(
        'inline-flex h-qty-wide w-14 shrink-0 items-center justify-center rounded-md border text-main-dark outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
        added
          ? 'border-main bg-main-chosen-bg'
          : 'border-line bg-surface hover:bg-main-chosen-bg',
      )}
    >
      {added ? (
        <Check className="h-4 w-4" aria-hidden />
      ) : (
        <Plus className="h-4 w-4" aria-hidden />
      )}
    </button>
  )
}

/** Large round sign of a finished step, over its title. */
export function WsResultHead({
  tone,
  icon,
  title,
  body,
}: {
  tone: 'ok' | 'warn'
  icon: SharedIconName
  title: string
  body: string
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <span
        aria-hidden
        className={cn(
          'mb-3 flex h-18 w-18 items-center justify-center rounded-full',
          tone === 'ok'
            ? 'bg-ok-bg text-ok-area-ink'
            : 'bg-warn-bg text-warn-ink',
        )}
      >
        <SharedIcon name={icon} className="h-9 w-9" />
      </span>
      <h3 className="text-2xl font-bold text-ink">{title}</h3>
      <WsText size="item" tone="quiet">
        {body}
      </WsText>
    </div>
  )
}

/** White card over the lists of a page, until somebody has dealt with it. */
export function WsPageCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="shrink-0 border-b border-line bg-page p-2 sm:p-3 lg:p-workspace-gap">
      <section className="rounded-card border border-line bg-surface">
        {children}
      </section>
    </div>
  )
}
