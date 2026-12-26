import * as React from 'react'
import { cn } from '@/lib/cn'

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-control w-full min-w-0 rounded-md border border-control bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-quiet focus-visible:border-2 focus-visible:border-main focus-visible:ring-3 focus-visible:ring-field-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-info-bg disabled:text-ink-quiet aria-invalid:border-2 aria-invalid:border-danger aria-invalid:ring-3 aria-invalid:ring-field-ring-bad',
        className,
      )}
      {...props}
    />
  )
}

export { Input }
