import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@/i18n'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import {
  APP_ERROR_ALLOWED_KEYS,
  classifyErrorCode,
  flushLocalAppErrors,
  recordLocalAppError,
} from '@/sync/errors'

const CODE = 'err-test'

function CrashPanel({ shouldCrash }: { shouldCrash: boolean }) {
  if (shouldCrash) {
    throw new TypeError('Failed rendering patient Jean Mbarga (+237677001122)')
  }
  return <div>Safe Panel Content</div>
}

describe('Stage 2b Step 11: sanitized app error reporting and panel error boundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  beforeEach(async () => {
    await deleteHospitalDb(CODE)
  })

  it('stores error offline and sends ONLY the exact 6 allowed app_errors fields without patient data', async () => {
    const rawErr = new TypeError('Failed for patient Amadou Diallo 50000 XAF')
    const errorCode = classifyErrorCode(rawErr)
    expect(errorCode).not.toContain('Amadou')
    expect(errorCode).toBe('type_error')

    await recordLocalAppError({
      hospitalCode: CODE,
      deviceNumber: 3,
      screen: 'patients',
      errorCode,
      occurredAt: '2026-12-24T12:00:00.000Z',
    })

    const sentPayloads: Array<Record<string, unknown>> = []
    // First attempt fails (offline) -> stays unsent
    const failedCount = await flushLocalAppErrors(
      CODE,
      'staff-1',
      async () => false,
    )
    expect(failedCount).toBe(0)

    const db = getHospitalDb(CODE)
    expect((await db.local_app_errors.toArray())[0]?.sent_at).toBeNull()

    // Second attempt succeeds -> sends ONLY allowed keys
    const sentCount = await flushLocalAppErrors(
      CODE,
      'staff-1',
      async (payload) => {
        sentPayloads.push(payload)
        return true
      },
    )
    expect(sentCount).toBe(1)
    expect(sentPayloads).toHaveLength(1)
    expect(Object.keys(sentPayloads[0]).sort()).toEqual(
      [...APP_ERROR_ALLOWED_KEYS].sort(),
    )
    expect(JSON.stringify(sentPayloads[0])).not.toContain('Amadou')
    expect((await db.local_app_errors.toArray())[0]?.sent_at).not.toBeNull()
  })

  it('catches panel crashes without taking down navigation and resets when route changes', () => {
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const captured: string[] = []

    const { rerender } = render(
      <div>
        <nav>Sidebar Menu Still Works</nav>
        <PanelErrorBoundary
          resetKey="/h/err-test/cashier"
          title="This page ran into a problem"
          body="Your saved work is safe."
          retryLabel="Try again"
          onErrorCapture={(code) => captured.push(code)}
        >
          <CrashPanel shouldCrash={true} />
        </PanelErrorBoundary>
      </div>,
    )

    expect(screen.getByText('Sidebar Menu Still Works')).toBeInTheDocument()
    expect(screen.getByText('This page ran into a problem')).toBeInTheDocument()
    expect(captured).toEqual(['type_error'])

    // Navigating to another menu route resets the panel boundary cleanly
    rerender(
      <div>
        <nav>Sidebar Menu Still Works</nav>
        <PanelErrorBoundary
          resetKey="/h/err-test/patients"
          title="This page ran into a problem"
          body="Your saved work is safe."
          retryLabel="Try again"
          onErrorCapture={(code) => captured.push(code)}
        >
          <CrashPanel shouldCrash={false} />
        </PanelErrorBoundary>
      </div>,
    )

    expect(screen.getByText('Safe Panel Content')).toBeInTheDocument()
    expect(
      screen.queryByText('This page ran into a problem'),
    ).not.toBeInTheDocument()

    // Pressing Try again resets boundary too
    rerender(
      <div>
        <PanelErrorBoundary
          resetKey="/h/err-test/other"
          title="This page ran into a problem"
          body="Your saved work is safe."
          retryLabel="Try again"
          onErrorCapture={(code) => captured.push(code)}
        >
          <CrashPanel shouldCrash={true} />
        </PanelErrorBoundary>
      </div>,
    )
    expect(screen.getByText('This page ran into a problem')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    consoleErr.mockRestore()
  })
})
