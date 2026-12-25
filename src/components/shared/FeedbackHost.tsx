import { useSyncExternalStore } from 'react'
import { cn } from 'cn'
import { ScanResult, type ScanResultKind } from '@/components/shared/ScanResult'
import { Toast } from '@/components/shared/Toast'

export type FeedbackItem =
  | {
      type: 'toast'
      id: number
      message: string
      undoLabel?: string
      onUndo?: () => void
      durationMs?: number
    }
  | {
      type: 'scan'
      id: number
      kind: ScanResultKind
      title: string
      subtitle?: string
      playSound?: boolean
    }

export interface FeedbackStore {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => FeedbackItem | null
  showToast: (
    item: Omit<Extract<FeedbackItem, { type: 'toast' }>, 'type' | 'id'>,
  ) => void
  showScan: (
    item: Omit<Extract<FeedbackItem, { type: 'scan' }>, 'type' | 'id'>,
  ) => void
  clear: () => void
}

export function createFeedbackStore(): FeedbackStore {
  let current: FeedbackItem | null = null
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
      return current
    },
    showToast(item) {
      current = { ...item, type: 'toast', id: nextId++ }
      emit()
    },
    showScan(item) {
      current = { ...item, type: 'scan', id: nextId++ }
      emit()
    },
    clear() {
      if (current === null) return
      current = null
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
  const item = useSyncExternalStore(store.subscribe, store.getSnapshot)

  if (!item) return null

  return (
    <div
      data-slot="feedback-viewport"
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-6 z-40 w-full px-6 md:pr-panel',
        className,
      )}
    >
      {item.type === 'toast' ? (
        <div className="flex justify-center">
          <Toast
            open
            eventKey={item.id}
            message={item.message}
            undoLabel={item.undoLabel}
            onUndo={item.onUndo}
            durationMs={item.durationMs}
            onClose={store.clear}
          />
        </div>
      ) : (
        <div className="flex justify-start">
          <ScanResult
            open
            eventKey={item.id}
            kind={item.kind}
            title={item.title}
            subtitle={item.subtitle}
            playSound={soundEnabled ? item.playSound : false}
            onClose={store.clear}
          />
        </div>
      )}
    </div>
  )
}
