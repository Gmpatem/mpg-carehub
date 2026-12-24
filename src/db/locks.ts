import { normalizeHospitalCode } from '@/config/hospital'

export type SyncLeaderTask = (signal: AbortSignal) => Promise<void> | void

/**
 * Ensures only one window/tab per hospital runs the sync engine at a time using Web Locks.
 * When the active window closes or releases, the waiting window automatically acquires the lock.
 */
export function startSyncLeaderLock(
  hospitalCode: string,
  runWhileLeader: SyncLeaderTask,
): () => void {
  const normalized = normalizeHospitalCode(hospitalCode)
  const lockName = `mpg-carehub:sync:${normalized}`
  const requestController = new AbortController()
  let leaderRelease: (() => void) | null = null
  let stopped = false

  const execute = async () => {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      try {
        await navigator.locks.request(
          lockName,
          { mode: 'exclusive', signal: requestController.signal },
          async () => {
            if (stopped) return
            const activeController = new AbortController()
            leaderRelease = () => {
              activeController.abort()
            }
            try {
              await runWhileLeader(activeController.signal)
            } finally {
              leaderRelease = null
            }
          },
        )
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        throw err
      }
      return
    }

    // Fallback when navigator.locks is unavailable (e.g. non-browser test environments)
    if (!stopped) {
      const activeController = new AbortController()
      leaderRelease = () => {
        activeController.abort()
      }
      try {
        await runWhileLeader(activeController.signal)
      } finally {
        leaderRelease = null
      }
    }
  }

  void execute()

  return () => {
    if (stopped) return
    stopped = true
    requestController.abort()
    leaderRelease?.()
  }
}
