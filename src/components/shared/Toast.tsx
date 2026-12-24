import { useEffect } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'

export interface ToastProps {
  /** Message text shown on a single line. */
  message: string
  /** Whether the toast is visible. */
  open: boolean
  /** Called when the toast duration expires or undo is used. */
  onClose: () => void
  /** Optional undo button label (extends stay to 6 seconds). */
  undoLabel?: string
  /** Optional callback when Undo is pressed. */
  onUndo?: () => void
  /** Override auto-dismiss time in milliseconds (default 4000, or 6000 with undo). */
  durationMs?: number
  className?: string
}

export function Toast({
  message,
  open,
  onClose,
  undoLabel,
  onUndo,
  durationMs,
  className,
}: ToastProps) {
  const timeoutMs = durationMs ?? (onUndo ? 6000 : 4000)

  useEffect(() => {
    if (!open || timeoutMs <= 0) return
    const timer = window.setTimeout(onClose, timeoutMs)
    return () => window.clearTimeout(timer)
  }, [open, timeoutMs, onClose])

  if (!open) return null

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="toast"
      className={cn(
        'fixed bottom-6 left-1/2 z-50 flex min-h-control -translate-x-1/2 items-center gap-4 rounded-md bg-ink px-4 py-2 text-base font-semibold text-on-main shadow-lg animate-dialog',
        className,
      )}
    >
      <span className="whitespace-nowrap">{message}</span>
      {onUndo && undoLabel ? (
        <Button
          type="button"
          variant="other"
          size="sm"
          onClick={() => {
            onUndo()
            onClose()
          }}
        >
          {undoLabel}
        </Button>
      ) : null}
    </div>
  )
}
