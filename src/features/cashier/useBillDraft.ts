import { useCallback, useEffect, useRef, useState } from 'react'
import { billDraftScreen, type PendingVisitMeta } from '@/db/billDrafts'
import { subscribeDraftsChanges } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import type { BillItemRecord } from '@/db/types'
import type { BillDraftLine } from '@/rules/billDraft'

/**
 * What is typed on the chosen bill but not saved yet. It is kept on this
 * computer after every change, so nothing is lost when the app closes.
 */
export function useBillDraft({
  hospitalCode,
  staffId,
  visitId,
  isSaved,
  savedItems,
  pendingFromPage,
}: {
  hospitalCode: string
  staffId: string
  visitId: string
  /** False while the bill itself still waits for its first save. */
  isSaved: boolean
  savedItems: readonly BillItemRecord[] | undefined
  /** Handed over by the page that started this bill. */
  pendingFromPage?: PendingVisitMeta
}) {
  const [lines, setLines] = useState<BillDraftLine[]>([])
  const [buyerName, setBuyerName] = useState('')
  const [pending, setPending] = useState<PendingVisitMeta | null>(
    () => pendingFromPage ?? null,
  )
  const [loadedScreen, setLoadedScreen] = useState('')
  const generationRef = useRef(0)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const writingRef = useRef(0)
  const screen = visitId ? billDraftScreen(visitId) : ''

  useEffect(() => {
    setLines([])
    setBuyerName('')
    setPending(pendingFromPage ?? null)
    if (!staffId || !screen) return
    let cancelled = false
    const load = async () => {
      const draft = await readPersonDraft(hospitalCode, staffId, screen)
      if (cancelled || writingRef.current > 0) return
      const data = draft?.data ?? {}
      setLines(Array.isArray(data.items) ? (data.items as BillDraftLine[]) : [])
      if (typeof data.buyerName === 'string') setBuyerName(data.buyerName)
      if (data.pendingVisit && typeof data.pendingVisit === 'object') {
        setPending(data.pendingVisit as PendingVisitMeta)
      }
      setLoadedScreen(screen)
    }
    void load()
    const stop = subscribeDraftsChanges(hospitalCode, () => {
      if (writingRef.current === 0) void load()
    })
    return () => {
      cancelled = true
      stop()
    }
    // The page's own hand-over counts only when the bill changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hospitalCode, staffId, screen])

  // Rows that were saved meanwhile, also from another tab, are not drafts.
  useEffect(() => {
    const ids = new Set((savedItems ?? []).map((item) => item.id))
    if (ids.size === 0) return
    setLines((prev) => {
      const next = prev.filter((line) => !ids.has(line.id))
      return next.length === prev.length ? prev : next
    })
  }, [savedItems])

  const keep = useCallback(
    (nextLines: BillDraftLine[], nextBuyer: string) => {
      if (!staffId || !screen) return
      const generation = ++generationRef.current
      writingRef.current += 1
      queueRef.current = queueRef.current
        .then(async () => {
          if (generationRef.current !== generation) return
          if (nextLines.length === 0 && !nextBuyer.trim()) {
            await clearPersonDraft(hospitalCode, staffId, screen)
            return
          }
          await savePersonDraft(hospitalCode, staffId, screen, {
            items: nextLines,
            buyerName: nextBuyer,
            ...(pending && !isSaved ? { pendingVisit: pending } : {}),
          })
        })
        .catch(() => undefined)
        .finally(() => {
          writingRef.current -= 1
        })
    },
    [hospitalCode, staffId, screen, pending, isSaved],
  )

  return {
    screen,
    loaded: loadedScreen === screen,
    lines,
    buyerName,
    pendingVisit: isSaved ? null : pending,
    changeLines: (
      change: (prev: readonly BillDraftLine[]) => BillDraftLine[],
    ) =>
      setLines((prev) => {
        const next = change(prev)
        keep(next, buyerName)
        return next
      }),
    changeBuyerName: (name: string) => {
      setBuyerName(name)
      keep(lines, name)
    },
    /** Waits for writes under way, so a save never meets an older draft. */
    settle: async () => {
      generationRef.current += 1
      await queueRef.current
    },
    empty: () => setLines([]),
  }
}
