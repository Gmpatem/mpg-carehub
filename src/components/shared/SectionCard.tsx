import type * as React from 'react'
import { cn } from '@/lib/cn'
import { HelpText, SectionHeading } from '@/components/shared/Text'

export interface SectionCardProps {
  title?: string
  description?: string
  children: React.ReactNode
  className?: string
}

export function SectionCard({
  title,
  description,
  children,
  className,
}: SectionCardProps) {
  return (
    <section
      data-slot="section-card"
      className={cn(
        'flex flex-col gap-4 rounded-md border border-line bg-surface p-5',
        className,
      )}
    >
      {title || description ? (
        <div className="flex flex-col gap-1">
          {title ? <SectionHeading>{title}</SectionHeading> : null}
          {description ? <HelpText>{description}</HelpText> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}
