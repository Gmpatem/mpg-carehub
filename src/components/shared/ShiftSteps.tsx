import { Check } from 'lucide-react'
import { cn } from '@/lib/cn'

export type ShiftStepState = 'done' | 'current' | 'waiting'

export interface ShiftStepItem {
  label: string
  state: ShiftStepState
}

export interface ShiftStepsProps {
  steps: readonly ShiftStepItem[]
  ariaLabel?: string
  className?: string
}

/** Numbered steps on one line; a step that is done shows a tick. */
export function ShiftSteps({ steps, ariaLabel, className }: ShiftStepsProps) {
  return (
    <ol
      aria-label={ariaLabel}
      data-slot="shift-steps"
      className={cn('flex items-start', className)}
    >
      {steps.map((step, idx) => {
        const line = (done: boolean, hidden: boolean) => (
          <span
            aria-hidden
            className={cn(
              'h-px flex-1',
              hidden ? 'bg-transparent' : done ? 'bg-ok-area-line' : 'bg-line',
            )}
          />
        )
        return (
          <li
            key={step.label}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center"
          >
            <div className="flex w-full items-center">
              {line(steps[idx - 1]?.state === 'done', idx === 0)}
              <span
                aria-hidden
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-label font-bold tabular-nums',
                  step.state === 'done'
                    ? 'bg-ok-bg text-ok-area-ink'
                    : step.state === 'current'
                      ? 'bg-main text-on-main'
                      : 'bg-line-soft text-ink-quiet',
                )}
              >
                {step.state === 'done' ? (
                  <Check className="h-4 w-4" aria-hidden />
                ) : (
                  idx + 1
                )}
              </span>
              {line(step.state === 'done', idx === steps.length - 1)}
            </div>
            <span
              className={cn(
                'text-table',
                step.state === 'done'
                  ? 'font-semibold text-ok-area-ink'
                  : step.state === 'current'
                    ? 'font-semibold text-main-dark'
                    : 'text-ink-quiet',
              )}
            >
              {step.label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
