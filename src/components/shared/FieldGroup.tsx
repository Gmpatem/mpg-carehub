import type * as React from 'react'
import { cn } from '@/lib/cn'
import { Label } from '@/components/ui/label'

export interface FieldGroupProps {
  label: string
  help?: string
  error?: string
  children: React.ReactNode
  className?: string
}

export function FieldGroup({
  label,
  help,
  error,
  children,
  className,
}: FieldGroupProps) {
  return (
    <div
      data-slot="field-group"
      className={cn('flex flex-col gap-1', className)}
    >
      <Label>{label}</Label>
      {children}
      {error ? <p className="text-sm font-bold text-bad-ink">{error}</p> : null}
      {help ? <p className="text-sm text-ink-quiet">{help}</p> : null}
    </div>
  )
}
