import { useCallback, useRef, useState } from 'react'

/**
 * Synchronous re-entry lock that blocks double clicks and repeated Enter immediately.
 * Defers flipping React `submitting` state slightly so fast local saves avoid extra
 * button/form re-renders while slow network submits still display loading feedback.
 */
export function useSubmitLock() {
  const busyRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  const runLocked = useCallback(
    async <T>(task: () => Promise<T>): Promise<T | undefined> => {
      if (busyRef.current) return undefined
      busyRef.current = true
      const timer =
        typeof window !== 'undefined'
          ? window.setTimeout(() => {
              if (busyRef.current) setSubmitting(true)
            }, 100)
          : null
      try {
        return await task()
      } finally {
        if (timer !== null) window.clearTimeout(timer)
        busyRef.current = false
        setSubmitting(false)
      }
    },
    [],
  )

  return { submitting, runLocked }
}
