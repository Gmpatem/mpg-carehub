import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/cn'
import { Slot } from 'radix-ui'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md border whitespace-nowrap transition-colors duration-100 active:translate-y-px outline-none select-none focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2 disabled:pointer-events-none disabled:active:translate-y-0 disabled:not-data-[loading=true]:bg-info-bg disabled:not-data-[loading=true]:text-ink-quiet disabled:not-data-[loading=true]:border-line [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-5',
  {
    variants: {
      variant: {
        main: 'border-transparent bg-main font-bold text-on-main hover:bg-main-dark active:bg-main-dark',
        other:
          'border-control bg-surface font-semibold text-ink hover:bg-page active:bg-page',
        danger:
          'border-transparent bg-danger font-bold text-on-main hover:bg-bad-ink active:bg-bad-ink',
        ghost:
          'border-transparent bg-transparent font-semibold text-ink hover:bg-info-bg active:bg-info-bg',
        link: 'border-transparent bg-transparent font-semibold text-main-dark underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-control px-4 text-base',
        sm: 'h-control-sm px-3 text-base',
        lg: 'h-control-lg px-6 text-lg',
        icon: 'size-control',
        'icon-sm': 'size-control-sm',
      },
    },
    defaultVariants: {
      variant: 'main',
      size: 'default',
    },
  },
)

export interface ButtonProps
  extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
  loading?: boolean
  loadingLabel?: string
  shortcut?: string
}

const WORKING_DELAY_MS = 300

function Button({
  className,
  variant = 'main',
  size = 'default',
  asChild = false,
  loading = false,
  loadingLabel,
  shortcut,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const [delayedLoading, setDelayedLoading] = React.useState(false)

  React.useEffect(() => {
    if (!loading) return
    const timer = window.setTimeout(() => {
      setDelayedLoading(true)
    }, WORKING_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      setDelayedLoading(false)
    }
  }, [loading])

  const showWorking = Boolean(loading && delayedLoading)

  if (asChild) {
    return (
      <Slot.Root
        data-slot="button"
        data-variant={variant}
        data-size={size}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      >
        {children}
      </Slot.Root>
    )
  }

  const idleContent = (
    <>
      {children}
      {shortcut ? (
        <kbd className="shrink-0 rounded-sm border border-current/40 px-1.5 py-0.5 text-sm leading-none font-semibold">
          {shortcut}
        </kbd>
      ) : null}
    </>
  )

  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-loading={loading ? 'true' : undefined}
      data-working={showWorking ? 'true' : undefined}
      disabled={disabled || loading}
      className={cn(
        buttonVariants({ variant, size, className }),
        showWorking &&
          'inline-grid grid-cols-1 grid-rows-1 justify-items-center',
        loading &&
          showWorking &&
          variant === 'main' &&
          'bg-main-dark text-on-main',
      )}
      {...props}
    >
      {showWorking ? (
        <>
          <span
            aria-hidden="true"
            className="invisible col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
          >
            {idleContent}
          </span>
          <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2">
            <span
              aria-hidden="true"
              className="size-4 rounded-full border-2 border-current border-t-transparent animate-ring"
            />
            <span>{loadingLabel ?? children}</span>
          </span>
        </>
      ) : (
        idleContent
      )}
    </button>
  )
}

export { Button }
export { buttonVariants }
