import type * as React from 'react'
import { cn } from 'cn'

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
