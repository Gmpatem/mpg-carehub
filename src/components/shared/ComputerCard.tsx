import type { ReactNode } from 'react'
import { ChevronRight, Monitor } from 'lucide-react'
import { cn } from '@/lib/cn'

export function ComputerCard({
  name,
  department,
  status,
  staff,
  time,
  activity,
  detail,
  openLabel,
  onOpen,
  stale = false,
}: {
  name: string
  department: string
  status: ReactNode
  staff: string
  time: string
  activity: string
  detail?: string
  openLabel: string
  onOpen: () => void
  stale?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-line bg-surface p-4 text-left text-ink outline-none hover:border-main focus-visible:ring-2 focus-visible:ring-main"
    >
      <span className="flex items-start gap-3">
        <span
          className={cn(
            'rounded-md p-3',
            stale ? 'bg-warn-bg text-warn-ink' : 'bg-info-bg text-main',
          )}
        >
          <Monitor size={24} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-lg font-bold">{name}</span>
          <span className="text-sm text-ink-quiet">{department}</span>
        </span>
        {status}
      </span>
      <span className="flex justify-between gap-2 border-t border-line pt-3">
        <span className="font-semibold">{staff}</span>
        <span className="text-sm text-ink-quiet">{time}</span>
      </span>
      <span className="flex flex-col gap-1">
        <span className="font-semibold text-main">{activity}</span>
        {detail ? (
          <span className="text-sm text-ink-quiet">{detail}</span>
        ) : null}
      </span>
      <span className="mt-auto flex justify-between border-t border-line pt-3 text-sm font-semibold text-main">
        {openLabel}
        <ChevronRight size={18} />
      </span>
    </button>
  )
}
