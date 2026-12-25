import { useEffect, useState } from 'react'

function formatMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function useLockoutCountdown(lockoutUntilIso: string | null): {
  isLockedOut: boolean
  remainingMs: number
  formattedRemaining: string
} {
  const [anchor, setAnchor] = useState<{ until: string | null; now: number }>(
    () => ({ until: lockoutUntilIso, now: Date.now() }),
  )
  const [tickNowMs, setTickNowMs] = useState(() => Date.now())

  if (anchor.until !== lockoutUntilIso) {
    const presentMs = Date.now()
    setAnchor({ until: lockoutUntilIso, now: presentMs })
    setTickNowMs(presentMs)
  }

  const effectiveNow = Math.max(anchor.now, tickNowMs)
  const remainingMs = lockoutUntilIso
    ? Math.max(0, Date.parse(lockoutUntilIso) - effectiveNow)
    : 0
  const isLockedOut = remainingMs > 0

  useEffect(() => {
    if (!isLockedOut) return
    const timer = window.setTimeout(() => {
      setTickNowMs(Date.now())
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [isLockedOut, effectiveNow])

  return {
    isLockedOut,
    remainingMs,
    formattedRemaining: formatMmSs(remainingMs),
  }
}
