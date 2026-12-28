import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import type { Store } from '@/features/inventory/useStore'

/**
 * What somebody typed in a pop-up or page of the store. It is kept on this
 * computer with every change, so closing the pop-up loses nothing.
 */
export function useStockDraft<T extends object>({
  store,
  screen,
  empty,
  read,
  hasContent,
}: {
  store: Store
  screen: string
  empty: T
  /** Takes what was saved earlier, also by an older version of the app. */
  read: (saved: Record<string, unknown>) => T | Promise<T>
  hasContent: (draft: T) => boolean
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { hospitalCode, staffId } = store
  const [draft, setDraft] = useState(empty)
  const [loaded, setLoaded] = useState(false)
  /** Two quick scans come in before the page is drawn again. */
  const latest = useRef(draft)
  const readRef = useRef(read)
  const hasContentRef = useRef(hasContent)

  const show = useCallback((next: T) => {
    latest.current = next
    setDraft(next)
  }, [])

  useEffect(() => {
    if (!staffId) return
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, screen)
      .then((found) => (found ? readRef.current(found.data) : null))
      .then((saved) => {
        if (cancelled) return
        if (saved) show(saved)
        setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId, screen, show])

  const change = useCallback(
    (next: Partial<T> | ((now: T) => T)) => {
      const value =
        typeof next === 'function'
          ? next(latest.current)
          : { ...latest.current, ...next }
      show(value)
      if (!staffId) return
      void (hasContentRef.current(value)
        ? savePersonDraft(
            hospitalCode,
            staffId,
            screen,
            value as Record<string, unknown>,
          )
        : clearPersonDraft(hospitalCode, staffId, screen))
    },
    [hospitalCode, staffId, screen, show],
  )

  /** Cancel throws the draft away and offers it back for a moment. */
  const discard = useCallback(() => {
    const thrown = latest.current
    if (!staffId || !hasContentRef.current(thrown)) return
    void clearPersonDraft(hospitalCode, staffId, screen).then(() => {
      appFeedback.showToast({
        message: t('inventory:drafts.discarded'),
        undoLabel: t('common:actions.undo'),
        onUndo: () =>
          void savePersonDraft(
            hospitalCode,
            staffId,
            screen,
            thrown as Record<string, unknown>,
          ),
      })
    })
  }, [hospitalCode, staffId, screen, t])

  return { draft, latest, loaded, change, discard }
}
