import { useSyncExternalStore } from 'react'
import { cn } from '@/lib/cn'
import { ScanResult, type ScanResultKind } from '@/components/shared/ScanResult'
import { Toast, type ToastTone } from '@/components/shared/Toast'

export type ToastItem = {
  type: 'toast'
  id: number
  tone?: ToastTone
  message: string
  detail?: string
  actionLabel?: string
  onAction?: () => void
  undoLabel?: string
  onUndo?: () => void
  durationMs?: number
}

export type ScanItem = {
  type: 'scan'
  id: number
  kind: ScanResultKind
  title: string
  subtitle?: string
  playSound?: boolean
}

export type FeedbackSnapshot = {
  toasts: readonly ToastItem[]
  scan: ScanItem | null
}

const MAX_TOASTS = 3

export interface FeedbackStore {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => FeedbackSnapshot
  showToast: (item: Omit<ToastItem, 'type' | 'id'>) => void
  showScan: (item: Omit<ScanItem, 'type' | 'id'>) => void
  dismissToast: (id: number) => void
  clearScan: () => void
  clear: () => void
}

export function createFeedbackStore(): FeedbackStore {
  let snapshot: FeedbackSnapshot = { toasts: [], scan: null }
  let nextId = 1
  const listeners = new Set<() => void>()

  const emit = () => {
    for (const listener of listeners) listener()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot() {
      return snapshot
    },
    showToast(item) {
      const created: ToastItem = { ...item, type: 'toast', id: nextId++ }
      const kept = snapshot.toasts.slice(-(MAX_TOASTS - 1))
      snapshot = { ...snapshot, toasts: [...kept, created] }
      emit()
    },
    showScan(item) {
      const created: ScanItem = { ...item, type: 'scan', id: nextId++ }
      snapshot = { ...snapshot, scan: created }
      emit()
    },
    dismissToast(id) {
      const next = snapshot.toasts.filter((t) => t.id !== id)
      if (next.length === snapshot.toasts.length) return
      snapshot = { ...snapshot, toasts: next }
      emit()
    },
    clearScan() {
      if (snapshot.scan === null) return
      snapshot = { ...snapshot, scan: null }
      emit()
    },
    clear() {
      if (snapshot.toasts.length === 0 && snapshot.scan === null) return
      snapshot = { toasts: [], scan: null }
      emit()
    },
  }
}

export const appFeedback = createFeedbackStore()

export function FeedbackViewport({
  store = appFeedback,
  soundEnabled = true,
  className,
}: {
  store?: FeedbackStore
  soundEnabled?: boolean
  className?: string
}) {
  const { toasts, scan } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  )

  if (toasts.length === 0 && !scan) return null

  return (
    <div
      data-slot="feedback-viewport"
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col gap-3 px-4 md:px-6',
        className,
      )}
    >
      {scan ? (
        <div className="flex justify-start md:pr-panel">
          <ScanResult
            open
            eventKey={scan.id}
            kind={scan.kind}
            title={scan.title}
            subtitle={scan.subtitle}
            playSound={soundEnabled ? scan.playSound : false}
            onClose={store.clearScan}
          />
        </div>
      ) : null}

      {toasts.length > 0 ? (
        <div className="ml-auto flex w-full max-w-toast flex-col gap-2">
          {toasts.map((t) => (
            <Toast
              key={t.id}
              open
              eventKey={t.id}
              tone={t.tone}
              message={t.message}
              detail={t.detail}
              actionLabel={t.actionLabel}
              onAction={t.onAction}
              undoLabel={t.undoLabel}
              onUndo={t.onUndo}
              durationMs={t.durationMs}
              onClose={() => store.dismissToast(t.id)}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
