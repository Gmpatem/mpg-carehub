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
  UPDATE_CHECK_INTERVAL_MS,
  checkForAppUpdate,
} from '@/sync/pwa'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

describe('Stage 2b Step 9: PWA update checks, save waiting, and code page notice', () => {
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
})
