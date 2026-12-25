import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
} from 'react'

const NO_ERROR = Symbol('no_error')

const blockedResets = new Set<() => void>()
const onlineRecoveryListeners = new Set<() => void>()
let onlineListenerAttached = false

function ensureOnlineRecoveryListener(): void {
  if (onlineListenerAttached || typeof window === 'undefined') return
  onlineListenerAttached = true
  window.addEventListener('online', () => {
    resetAllBlockedLazyLoads()
    for (const listener of Array.from(onlineRecoveryListeners)) {
      listener()
    }
  })
}

export function resetAllBlockedLazyLoads(): void {
  for (const reset of Array.from(blockedResets)) {
    reset()
  }
}

export function subscribeLazyOnlineRecovery(listener: () => void): () => void {
  ensureOnlineRecoveryListener()
  onlineRecoveryListeners.add(listener)
  return () => {
    onlineRecoveryListeners.delete(listener)
  }
}

export async function loadWithRetry<T>(
  loader: () => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await loader()
    } catch (err) {
      lastErr = err
      if (attempt < maxAttempts) {
        const delayMs = import.meta.env.MODE === 'test' ? 10 : 150 * attempt
        await new Promise((r) => setTimeout(r, delayMs))
      }
    }
  }
  throw lastErr
}

// oxlint-disable-next-line typescript/no-explicit-any
export interface RetryableLazyHandle<T extends ComponentType<any>> {
  Component: ComponentType<ComponentProps<T>>
  preload: () => Promise<void>
  isLoaded: () => boolean
  resetBlocked: () => void
}

/**
 * Wraps a dynamic component import so transient errors retry up to 3 times,
 * stays blocked cleanly after 3 failures (no endless loop), and retries only
 * when Try again is pressed or when the online event fires.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export function retryableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): RetryableLazyHandle<T> {
  ensureOnlineRecoveryListener()
  let loadedComponent: T | null = null
  let blockedError: unknown = NO_ERROR
  let currentLazy: LazyExoticComponent<T> | null = null
  let inflightLoad: Promise<{ default: T }> | null = null

  const resetBlocked = () => {
    blockedError = NO_ERROR
    currentLazy = null
  }
  blockedResets.add(resetBlocked)

  const runLoad = (): Promise<{ default: T }> => {
    if (loadedComponent) {
      return Promise.resolve({ default: loadedComponent })
    }
    if (blockedError !== NO_ERROR) {
      return Promise.reject(blockedError)
    }
    if (!inflightLoad) {
      inflightLoad = loadWithRetry(loader, 3)
        .then((mod) => {
          loadedComponent = mod.default
          blockedError = NO_ERROR
          return mod
        })
        .catch((err) => {
          blockedError = err
          throw err
        })
        .finally(() => {
          inflightLoad = null
        })
    }
    return inflightLoad
  }

  const preload = async (): Promise<void> => {
    if (loadedComponent || blockedError !== NO_ERROR) return
    await runLoad()
  }

  function RetryableLazyWrapper(props: ComponentProps<T>) {
    if (loadedComponent) {
      return createElement(loadedComponent, props)
    }
    if (blockedError !== NO_ERROR) {
      throw blockedError
    }
    if (!currentLazy) {
      currentLazy = lazy(runLoad)
    }
    return createElement(currentLazy, props)
  }

  return {
    Component: RetryableLazyWrapper,
    preload,
    isLoaded: () => loadedComponent !== null,
    resetBlocked,
  }
}
