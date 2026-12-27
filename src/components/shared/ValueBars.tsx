import type { ReactNode } from 'react'

/** Relative magnitudes for a small, labeled category comparison. */
export function ValueBars({
  rows,
}: {
  rows: readonly {
    id: string
    label: string
    value: number
    formatted: ReactNode
  }[]
}) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div className="flex flex-col gap-6">
      {rows.map((row) => (
        <div key={row.id} className="flex flex-col gap-2">
          <div className="flex justify-between gap-3 text-sm font-semibold">
            <span>{row.label}</span>
            <span className="tabular-nums">{row.formatted}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-line-soft">
            <div
              className="h-full rounded-full bg-main"
              style={{ width: `${(Math.max(0, row.value) / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
