import { Button } from '@/components/ui/button'
import { Status } from '@/components/shared/Status'

/** Compact translated decision or activity rows, with no data dependencies. */
export function OfficeQueue(props: {
  empty: string
  rows: readonly {
    id: string
    label: string
    detail: string
    action: string
    status?: string
    onOpen: () => void
  }[]
}) {
  return (
    <div className="flex flex-col">
      {props.rows.length ? (
        props.rows.map((row) => (
          <div
            key={row.id}
            className="flex min-h-office-row items-center justify-between gap-4 border-b border-line py-3 last:border-0"
          >
            <div className="min-w-0">
              <p className="text-base font-semibold text-ink">{row.label}</p>
              <p className="text-sm text-ink-quiet">{row.detail}</p>
            </div>
            {row.status ? <Status tone="ok" label={row.status} /> : null}
            <Button
              variant={row.status ? 'link' : 'main'}
              size="sm"
              onClick={row.onOpen}
            >
              {row.action}
            </Button>
          </div>
        ))
      ) : (
        <p className="py-4 text-sm text-ink-quiet">{props.empty}</p>
      )}
    </div>
  )
}
