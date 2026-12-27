import { ChevronRight, Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

export interface DashboardMetric {
  id: string
  label: string
  value: string
  detail: string
  accent?: boolean
  onOpen: () => void
}

export interface DashboardRow {
  id: string
  label: string
  detail: string
  badge?: string
  onOpen: () => void
}

export interface OfficeDashboardProps {
  priority: DashboardMetric & { action: string; canOpen: boolean }
  metrics: readonly DashboardMetric[]
  collections: ReactNode
  methods: ReactNode
  attentionTitle: string
  attention: readonly DashboardRow[]
  activityTitle: string
  activity: readonly DashboardRow[]
  activityAction: string
  activityNote: string
  onOpenActivity: () => void
  emptyAttention: string
  emptyActivity: string
  notice?: ReactNode
}

/** Approved office Home arrangement. All values, words and actions come from its screen. */
export function OfficeDashboard(props: OfficeDashboardProps) {
  return (
    <section
      data-slot="office-dashboard"
      className="min-h-0 flex-1 overflow-y-auto bg-page p-4 md:px-7 md:py-6 animate-page"
    >
      <div className="flex w-full max-w-content flex-col gap-4">
        {props.notice}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-line border-l-8 border-l-main bg-surface p-5">
          <div className="flex min-w-0 items-start gap-4">
            <Inbox aria-hidden className="mt-1 h-6 w-6 shrink-0 text-main" />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-main-dark">
                {props.priority.label}
              </h2>
              <div className="flex flex-wrap items-center gap-x-12 gap-y-1">
                <span className="text-4xl font-bold tabular-nums text-ink">
                  {props.priority.value}
                </span>
                <p className="text-base text-ink-quiet">
                  {props.priority.detail}
                </p>
              </div>
            </div>
          </div>
          {props.priority.canOpen ? (
            <Button variant="main" onClick={props.priority.onOpen}>
              <ChevronRight aria-hidden className="h-4 w-4" />
              {props.priority.action}
            </Button>
          ) : null}
        </section>
        <div
          className={cn(
            'grid grid-cols-1 gap-4',
            props.metrics.length === 4
              ? 'md:grid-cols-2 lg:grid-cols-4'
              : 'md:grid-cols-3',
          )}
        >
          {props.metrics.map((metric) => (
            <button
              type="button"
              key={metric.id}
              onClick={metric.onOpen}
              className="flex min-w-0 flex-col items-start gap-1 rounded-md border border-line bg-surface px-4 py-3 text-left outline-none hover:border-main focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
            >
              <span className="text-sm font-semibold text-ink-quiet">
                {metric.label}
              </span>
              <span
                className={cn(
                  'text-2xl font-bold tabular-nums',
                  metric.accent ? 'text-main-dark' : 'text-ink',
                )}
              >
                {metric.value}
              </span>
              <span className="mt-3 text-sm text-ink-quiet">
                {metric.detail}
              </span>
            </button>
          ))}
        </div>
        <div
          className={cn(
            'grid grid-cols-1 gap-4',
            props.methods && 'lg:grid-cols-5',
          )}
        >
          <div className={cn('min-w-0', props.methods && 'lg:col-span-3')}>
            {props.collections}
          </div>
          {props.methods ? (
            <div className="min-w-0 lg:col-span-2">{props.methods}</div>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <section className="min-w-0 rounded-md border border-line bg-surface px-5 py-3 lg:col-span-3">
            <h2 className="mb-1 text-lg font-bold text-ink">
              {props.attentionTitle}
            </h2>
            {props.attention.length ? (
              props.attention.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={row.onOpen}
                  className="flex min-h-control w-full items-center gap-4 border-b border-line py-2 text-left last:border-0 outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                >
                  <span className="flex-1 text-base font-semibold text-ink">
                    {row.label}
                  </span>
                  <span className="hidden flex-1 text-sm text-ink-quiet sm:block">
                    {row.detail}
                  </span>
                  <span className="rounded-label bg-warn-bg px-2 py-1 text-label font-bold text-warn-ink">
                    {row.badge}
                  </span>
                </button>
              ))
            ) : (
              <p className="py-4 text-sm text-ink-quiet">
                {props.emptyAttention}
              </p>
            )}
          </section>
          <section className="min-w-0 rounded-md border border-line bg-surface px-5 py-3 lg:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-ink">
                {props.activityTitle}
              </h2>
              <Button variant="link" onClick={props.onOpenActivity}>
                {props.activityAction}
                <ChevronRight aria-hidden className="h-4 w-4" />
              </Button>
            </div>
            {props.activity.length ? (
              props.activity.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={row.onOpen}
                  className="flex min-h-control w-full items-center gap-4 py-2 text-left outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                >
                  <span className="text-sm font-semibold text-ink">
                    {row.label}
                  </span>
                  <span className="ml-auto text-sm text-ink-quiet">
                    {row.detail}
                  </span>
                </button>
              ))
            ) : (
              <p className="py-4 text-sm text-ink-quiet">
                {props.emptyActivity}
              </p>
            )}
            <p className="mt-1 text-xs text-ink-quiet">{props.activityNote}</p>
          </section>
        </div>
      </div>
    </section>
  )
}
