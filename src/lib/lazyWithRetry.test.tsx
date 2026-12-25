import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { retryableLazy } from '@/lib/lazyWithRetry'

afterEach(() => {
  cleanup()
})

describe('Stage 3 Step 1.4: retryableLazy 3-try cap and manual/online recovery', () => {
  it('stops after 3 failed tries, renders error boundary with Try again, and retries only on Try again or online', async () => {
    let shouldFail = true
    let calls = 0
    const handle = retryableLazy(async () => {
      calls += 1
      if (shouldFail) {
        throw new Error('ChunkLoadError: offline')
      }
      const Recovered = () => <div>Recovered Screen</div>
      return { default: Recovered }
    })

    const spyErr = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    try {
      const { rerender } = render(
        <PanelErrorBoundary
          resetKey="step1-4"
          title="This page ran into a problem"
          body="Your saved data is safe."
          retryLabel="Try again"
          onRetry={() => handle.resetBlocked?.()}
        >
          <Suspense fallback={<div>Loading…</div>}>
            <handle.Component />
          </Suspense>
        </PanelErrorBoundary>,
      )

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: 'Try again' }),
        ).toBeInTheDocument()
      })
      expect(calls).toBe(3)

      // Calling preload or re-rendering while still blocked must make 0 additional requests
      await handle.preload().catch(() => undefined)
      rerender(
        <PanelErrorBoundary
          resetKey="step1-4"
          title="This page ran into a problem"
          body="Your saved data is safe."
          retryLabel="Try again"
          onRetry={() => handle.resetBlocked?.()}
        >
          <Suspense fallback={<div>Loading…</div>}>
            <handle.Component />
          </Suspense>
        </PanelErrorBoundary>,
      )
      await new Promise((r) => setTimeout(r, 30))
      expect(calls).toBe(3)

      // Pressing Try again resets the block and retries cleanly
      shouldFail = false
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await expect(
        screen.findByText('Recovered Screen'),
      ).resolves.toBeInTheDocument()
      expect(calls).toBe(4)
    } finally {
      spyErr.mockRestore()
    }
  })

  it('allows retries again automatically when the online event fires', async () => {
    let shouldFail = true
    let calls = 0
    const handle = retryableLazy(async () => {
      calls += 1
      if (shouldFail) {
        throw new Error('ChunkLoadError: offline')
      }
      const RecoveredOnline = () => <div>Recovered On Online</div>
      return { default: RecoveredOnline }
    })

    const spyErr = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    try {
      render(
        <PanelErrorBoundary
          resetKey="step1-4-online"
          title="This page ran into a problem"
          body="Your saved data is safe."
          retryLabel="Try again"
          onRetry={() => handle.resetBlocked?.()}
        >
          <Suspense fallback={<div>Loading…</div>}>
            <handle.Component />
          </Suspense>
        </PanelErrorBoundary>,
      )

      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: 'Try again' }),
        ).toBeInTheDocument()
      })
      expect(calls).toBe(3)

      shouldFail = false
      window.dispatchEvent(new Event('online'))
      await expect(
        screen.findByText('Recovered On Online'),
      ).resolves.toBeInTheDocument()
      expect(calls).toBe(4)
    } finally {
      spyErr.mockRestore()
    }
  })
})
