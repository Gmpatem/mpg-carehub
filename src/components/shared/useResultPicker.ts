import { useEffect, useId, useRef, useState } from 'react'
import type * as React from 'react'

/**
 * Choosing a result with the keyboard: arrows move, Enter takes the marked
 * one. Enter pressed before the results belong to what is typed waits for
 * them, so a fast typist never gets the row of an earlier search.
 */
export function useResultPicker({
  query,
  resultsQuery,
  count,
  onTake,
}: {
  query: string
  /** What the results were searched with. */
  resultsQuery?: string
  count: number
  onTake: (index: number) => void
}) {
  const listId = useId()
  const waitingRef = useRef<string | null>(null)
  const [marked, setMarked] = useState({ query: '', index: 0 })
  const typed = query.trim().length > 0
  const fresh = resultsQuery === undefined || resultsQuery === query
  const index =
    marked.query === query && marked.index < count ? marked.index : 0

  useEffect(() => {
    if (waitingRef.current === null) return
    if (waitingRef.current !== query || !typed) {
      waitingRef.current = null
      return
    }
    if (!fresh) return
    waitingRef.current = null
    if (count > 0) onTake(0)
  }, [query, typed, fresh, count, onTake])

  /** Returns true when the key was for the results. */
  const handleKey = (event: React.KeyboardEvent): boolean => {
    if (!typed) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : count - 1
      setMarked({ query, index: count ? (index + step) % count : 0 })
      return true
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!fresh) waitingRef.current = query
      else if (count > 0) onTake(index)
      return true
    }
    return false
  }

  return {
    listId,
    index,
    handleKey,
    optionId: (at: number) => `${listId}-${at}`,
  }
}
