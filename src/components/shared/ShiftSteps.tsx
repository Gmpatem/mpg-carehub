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

export function ShiftSteps({ steps, ariaLabel, className }: ShiftStepsProps) {
  return (
    <ol
      aria-label={ariaLabel}
      data-slot="shift-steps"
      className={cn('flex items-start gap-2', className)}
    >
      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1
        return (
          <li
            key={step.label}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center"
          >
            <div className="flex w-full items-center">
              <span
                aria-hidden
                className={cn(
                  'h-0.5 flex-1',
                  idx === 0
                    ? 'bg-transparent'
                    : steps[idx - 1].state === 'done'
                      ? 'bg-ok-ink'
                      : 'bg-line',
                )}
              />
              <span
                aria-hidden
                className={cn(
                  'h-3 w-3 shrink-0 rounded-full',
                  step.state === 'done'
                    ? 'bg-ok-ink'
                    : step.state === 'current'
                      ? 'border-2 border-warn-ink bg-surface'
                      : 'bg-line',
                )}
              />
              <span
                aria-hidden
                className={cn(
                  'h-0.5 flex-1',
                  isLast
                    ? 'bg-transparent'
                    : step.state === 'done'
                      ? 'bg-ok-ink'
                      : 'bg-line',
                )}
              />
            </div>
            <span
              className={cn(
                'text-xs font-semibold',
                step.state === 'done'
                  ? 'text-ok-ink'
                  : step.state === 'current'
                    ? 'text-warn-ink'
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
