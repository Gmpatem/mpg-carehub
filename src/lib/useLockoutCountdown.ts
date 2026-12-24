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
  const [nowMs, setNowMs] = useState(() => Date.now())

  const remainingMs = lockoutUntilIso
    ? Math.max(0, Date.parse(lockoutUntilIso) - nowMs)
    : 0
  const isLockedOut = remainingMs > 0

  useEffect(() => {
    if (!isLockedOut) return
    const timer = window.setTimeout(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [isLockedOut, nowMs])

  return {
    isLockedOut,
    remainingMs,
    formattedRemaining: formatMmSs(remainingMs),
  }
}
