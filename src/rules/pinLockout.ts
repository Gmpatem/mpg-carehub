export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT = 5
export const INACTIVITY_LOCK_MS = 10 * 60 * 1000

const LOCKOUT_SCHEDULE_MS = [60_000, 120_000, 300_000, 900_000] as const

export function getPinLockoutMs(failedAttempts: number): number {
  if (failedAttempts < MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT) {
    return 0
  }
  const index = Math.min(
    failedAttempts - MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
    LOCKOUT_SCHEDULE_MS.length - 1,
  )
  return LOCKOUT_SCHEDULE_MS[index]
}

export function needsPasswordReauth(
  lastUnlockedAtIso: string,
  nowMs = Date.now(),
): boolean {
  const lastMs = Date.parse(lastUnlockedAtIso)
  if (!Number.isFinite(lastMs)) return true
  return nowMs - lastMs >= THIRTY_DAYS_MS
}

export function formatCountdownMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
