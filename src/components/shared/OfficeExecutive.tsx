import type { ReactNode } from 'react'

/** Office overview with a wide decision column and a compact operations column. */
export function OfficeExecutive(props: {
  title: string
  description: string
  action: ReactNode
  financial: ReactNode
  chart: ReactNode
  decisions: ReactNode
  people: ReactNode
  attention: ReactNode
  notice?: ReactNode
}) {
  return (
    <section
      data-slot="office-executive"
      className="min-h-0 flex-1 overflow-y-auto bg-page p-4 md:px-7 md:py-6 animate-page"
    >
      <div className="flex w-full max-w-content flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-ink">{props.title}</h2>
            <p className="text-sm text-ink-quiet">{props.description}</p>
          </div>
          {props.action}
        </div>
        {props.notice}
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-5">
          <div className="min-w-0 lg:col-span-3">{props.financial}</div>
          <div className="min-w-0 lg:col-span-2">{props.chart}</div>
          <div className="min-w-0 lg:col-span-3">{props.decisions}</div>
          <div className="min-w-0 lg:col-span-2">{props.people}</div>
        </div>
        {props.attention}
      </div>
    </section>
  )
}
