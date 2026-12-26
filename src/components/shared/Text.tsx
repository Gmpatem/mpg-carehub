import type * as React from 'react'
import { cn } from '@/lib/cn'

export function SectionHeading({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <h2 className={cn('text-lg font-bold text-ink', className)}>{children}</h2>
  )
}

export function BodyText({
  children,
  tone = 'normal',
  weight = 'normal',
  numeric = false,
  className,
}: {
  children: React.ReactNode
  tone?: 'normal' | 'quiet'
  weight?: 'normal' | 'semibold' | 'bold'
  numeric?: boolean
  className?: string
}) {
  return (
    <p
      className={cn(
        'text-base',
        tone === 'quiet' ? 'text-ink-quiet' : 'text-ink',
        weight === 'bold'
          ? 'font-bold'
          : weight === 'semibold'
            ? 'font-semibold'
            : 'font-normal',
        numeric && 'tabular-nums',
        className,
      )}
    >
      {children}
    </p>
  )
}

export function HelpText({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return <p className={cn('text-sm text-ink-quiet', className)}>{children}</p>
}

export function ToneText({
  children,
  tone = 'normal',
  size = 'sm',
  numeric = false,
}: {
  children: React.ReactNode
  tone?: 'normal' | 'quiet' | 'bad' | 'warn' | 'ok'
  size?: 'sm' | 'base'
  numeric?: boolean
}) {
  return (
    <span
      className={cn(
        size === 'sm' ? 'text-sm' : 'text-base',
        tone === 'bad'
          ? 'text-bad-ink'
          : tone === 'warn'
            ? 'text-warn-ink'
            : tone === 'ok'
              ? 'text-ok-ink'
              : tone === 'quiet'
                ? 'text-ink-quiet'
                : 'text-ink',
        numeric && 'tabular-nums',
      )}
    >
      {children}
    </span>
  )
}

export function InlineLink({
  href,
  children,
}: {
  href: string
  children: React.ReactNode
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-4 outline-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
    >
      {children}
    </a>
  )
}

export function FactRow({
  label,
  value,
  numeric = false,
}: {
  label: string
  value: React.ReactNode
  numeric?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-base text-ink-quiet">{label}</span>
      <span
        className={cn(
          'text-base font-bold text-ink',
          numeric && 'tabular-nums',
        )}
      >
        {value}
      </span>
    </div>
  )
}

export function NumberedSteps({ items }: { items: readonly string[] }) {
  return (
    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-base text-ink">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ol>
  )
}

export function KeyBadge({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-sm border border-line bg-transparent px-1.5 py-0.5 text-xs font-semibold">
      {children}
    </kbd>
  )
}

export function CardSectionBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-page p-4">
      {children}
    </div>
  )
}
