import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLockoutCountdown } from '@/lib/useLockoutCountdown'

function CountdownProbe({ until }: { until: string | null }) {
  const { formattedRemaining, isLockedOut } = useLockoutCountdown(until)
  return (
    <div data-testid="probe">
      {isLockedOut ? formattedRemaining : 'unlocked'}
    </div>
  )
}

describe('Item 15: useLockoutCountdown', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('uses the current time when lockout begins so a 1-minute wait starts at 1:00 rather than adding earlier idle time', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-24T10:00:00.000Z'))

    const { rerender } = render(<CountdownProbe until={null} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('unlocked')

    // User spends 5 seconds typing 5 wrong PINs
    vi.advanceTimersByTime(5000)
    const lockoutUntil = new Date(Date.now() + 60_000).toISOString()

    rerender(<CountdownProbe until={lockoutUntil} />)
    expect(screen.getByTestId('probe')).toHaveTextContent('1:00')
  })
})
