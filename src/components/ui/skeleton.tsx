import * as React from 'react'
import { cn } from '@/lib/cn'

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('h-4 rounded-sm bg-info-bg animate-breathe', className)}
      {...props}
    />
  )
}

export { Skeleton }
