import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type LazyExoticComponent,
} from 'react'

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
}

/**
 * Wraps a dynamic component import so transient network errors retry automatically,
 * failed imports are never cached/remembered, and a successful background preload
 * makes future renders synchronous without another network request.
 */
// oxlint-disable-next-line typescript/no-explicit-any
export function retryableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): RetryableLazyHandle<T> {
  let loadedComponent: T | null = null
  let currentLazy: LazyExoticComponent<T> | null = null
  let inflightLoad: Promise<{ default: T }> | null = null

  const runLoad = (): Promise<{ default: T }> => {
    if (loadedComponent) {
      return Promise.resolve({ default: loadedComponent })
    }
    if (!inflightLoad) {
      inflightLoad = loadWithRetry(loader)
        .then((mod) => {
          loadedComponent = mod.default
          return mod
        })
        .catch((err) => {
          currentLazy = null
          throw err
        })
        .finally(() => {
          inflightLoad = null
        })
    }
    return inflightLoad
  }

  const preload = async (): Promise<void> => {
    if (loadedComponent) return
    await runLoad()
  }

  function RetryableLazyWrapper(props: ComponentProps<T>) {
    if (loadedComponent) {
      return createElement(loadedComponent, props)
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
  }
}
