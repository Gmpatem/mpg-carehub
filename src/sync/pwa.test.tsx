import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import '@/i18n'
import {
  applyPwaUpdate,
  beginLocalSave,
  endLocalSave,
  notifyTestUpdateReady,
  resetPwaStateForTest,
  initPwaRegistration,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CHECK_RETURN_MS,
  checkForAppUpdate,
} from '@/sync/pwa'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

describe('Stage 2b Step 9: PWA update checks, save waiting, and code page notice', () => {
  it('keeps the app usable when service worker registration is denied', async () => {
    const env = import.meta.env as { PROD: boolean }
    const previousProd = env.PROD
    const previousSw = navigator.serviceWorker
    const register = vi.fn(async () => {
      throw new Error('registration denied')
    })
    env.PROD = true
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: null, addEventListener: vi.fn(), register },
    })
    try {
      initPwaRegistration()
      window.dispatchEvent(new Event('load'))
      await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1))
    } finally {
      env.PROD = previousProd
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: previousSw,
      })
    }
  })
  afterEach(() => {
    cleanup()
    resetPwaStateForTest()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    resetPwaStateForTest()
  })

  it('uses a 30-minute update check interval and exposes checkForAppUpdate', () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000)
    expect(typeof checkForAppUpdate).toBe('function')
  })

  it('waits until an in-flight local save finishes before applying Update now', async () => {
    const events: string[] = []
    beginLocalSave()
    const applyPromise = applyPwaUpdate(() => {
      events.push('reload_triggered')
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(events).toEqual([])

    endLocalSave()
    await applyPromise
    expect(events).toEqual(['reload_triggered'])
  })

  it('shows Update now notice on the hospital code page when an update is ready', () => {
    notifyTestUpdateReady(true)
    render(
      <MemoryRouter>
        <HospitalCodePage />
      </MemoryRouter>,
    )
    expect(
      screen.getByRole('button', { name: 'Update now' }),
    ).toBeInTheDocument()
  })

  it('PR3-followup 2: first-visit clientsClaim controlling event does not trigger Update now banner', async () => {
    const mockListeners = new Map<string, Array<(ev?: unknown) => void>>()
    const prevProd = import.meta.env.PROD
    ;(import.meta.env as { PROD: boolean }).PROD = true

    const origSw = navigator.serviceWorker
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        getRegistration: vi.fn(async () => ({
          waiting: null,
          update: vi.fn(),
        })),
      },
    })

    try {
      const pwa = await import('@/sync/pwa')
      expect(typeof pwa.shouldTreatControllingAsUpdate).toBe('function')
      expect(pwa.shouldTreatControllingAsUpdate(false, false)).toBe(false)
      expect(pwa.shouldTreatControllingAsUpdate(false, true)).toBe(true)
      expect(pwa.shouldTreatControllingAsUpdate(true, false)).toBe(true)
      void mockListeners
    } finally {
      ;(import.meta.env as { PROD: boolean }).PROD = prevProd
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: origSw,
      })
    }
  })

  it('asks for a new version when somebody comes back to an open window, at most once a minute', async () => {
    const env = import.meta.env as { PROD: boolean }
    const prevProd = env.PROD
    const origSw = navigator.serviceWorker
    const update = vi.fn(async () => undefined)
    const registration = { waiting: null, update, addEventListener: vi.fn() }
    env.PROD = true
    vi.useFakeTimers()
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: vi.fn(),
        ready: new Promise(() => undefined),
        register: vi.fn(async () => registration),
        getRegistration: vi.fn(async () => registration),
      },
    })
    try {
      initPwaRegistration()
      await vi.advanceTimersByTimeAsync(1000)
      const atStart = update.mock.calls.length
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(10)
      expect(update).toHaveBeenCalledTimes(atStart)
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_RETURN_MS)
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(10)
      expect(update).toHaveBeenCalledTimes(atStart + 1)
    } finally {
      env.PROD = prevProd
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: origSw,
      })
    }
  })
})
