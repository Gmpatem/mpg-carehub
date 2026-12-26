import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, Info, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/button'

export type ToastTone = 'ok' | 'info' | 'warn' | 'bad'

export interface ToastProps {
  /** Tone controls icon, colour, ARIA role, and whether the toast stays open. */
  tone?: ToastTone
  /** Bold first line message text. */
  message: string
  /** Optional second line detail or reason. */
  detail?: string
  /** Whether the toast is visible. */
  open: boolean
  /** Unique key per toast so parent redraws never restart the timer. */
  eventKey?: number | string
  /** Called when the toast closes (auto-dismiss or cross button). */
  onClose: () => void
  /** Optional accessible label for the close cross button. */
  closeLabel?: string
  /** Optional single action button label. */
  actionLabel?: string
  /** Optional callback when the action button is pressed. */
  onAction?: () => void
  /** Optional undo button label (legacy alias for actionLabel; extends stay to 6 seconds). */
  undoLabel?: string
  /** Optional callback when Undo is pressed. */
  onUndo?: () => void
  /** Override auto-dismiss time in ms (default: 4000, 6000 with undo, never for tone='bad'). */
  durationMs?: number
  className?: string
}

const ICON_TONE: Record<ToastTone, string> = {
  ok: 'bg-ok-bg text-ok-ink',
  info: 'bg-info-bg text-info-ink',
  warn: 'bg-warn-bg text-warn-ink',
  bad: 'bg-bad-bg text-bad-ink',
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'bad') return <AlertCircle className="h-4 w-4" aria-hidden />
  if (tone === 'warn') return <AlertTriangle className="h-4 w-4" aria-hidden />
  if (tone === 'info') return <Info className="h-4 w-4" aria-hidden />
  return <Check className="h-4 w-4" aria-hidden />
}

export function Toast({
  tone = 'ok',
  message,
  detail,
  open,
  eventKey = 0,
  onClose,
  closeLabel = 'Close',
  actionLabel,
  onAction,
  undoLabel,
  onUndo,
  durationMs,
  className,
}: ToastProps) {
  const isFailure = tone === 'bad'
  const effectiveActionLabel = actionLabel ?? undoLabel
  const effectiveAction = onAction ?? onUndo
  const timeoutMs = isFailure ? 0 : (durationMs ?? (onUndo ? 6000 : 4000))
  const [paused, setPaused] = useState(false)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open || paused || timeoutMs <= 0) return
    const timer = window.setTimeout(() => {
      onCloseRef.current()
    }, timeoutMs)
    return () => window.clearTimeout(timer)
  }, [open, paused, eventKey, timeoutMs])

  if (!open) return null

  return (
    <div
      role={isFailure ? 'alert' : 'status'}
      aria-live={isFailure ? 'assertive' : 'polite'}
      data-slot="toast"
      data-tone={tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        'pointer-events-auto flex w-full max-w-toast items-start gap-3 rounded-md bg-surface px-4 py-3 text-ink shadow-lg animate-toast',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
          ICON_TONE[tone],
        )}
      >
        <ToastIcon tone={tone} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="text-sm font-bold text-ink">{message}</div>
        {detail ? <div className="text-sm text-ink-quiet">{detail}</div> : null}
        {effectiveAction && effectiveActionLabel ? (
          <div className="pt-1">
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => {
                effectiveAction()
                onCloseRef.current()
              }}
            >
              {effectiveActionLabel}
            </Button>
          </div>
        ) : null}
      </div>

      <button
        type="button"
        aria-label={closeLabel}
        onClick={() => onCloseRef.current()}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-ink-quiet outline-none hover:bg-page hover:text-ink focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  )
}
