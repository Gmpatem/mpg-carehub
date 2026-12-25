import { describe, expect, it } from 'vitest'
import {
  formatCountdownMmSs,
  getPinLockoutMs,
  needsPasswordReauth,
} from '@/rules/pinLockout'

describe('pinLockout rules', () => {
  it('computes exponential lockout durations after 5 wrong tries up to 15 minutes', () => {
    expect(getPinLockoutMs(0)).toBe(0)
    expect(getPinLockoutMs(4)).toBe(0)
    expect(getPinLockoutMs(5)).toBe(60_000)
    expect(getPinLockoutMs(6)).toBe(120_000)
    expect(getPinLockoutMs(7)).toBe(300_000)
    expect(getPinLockoutMs(8)).toBe(900_000)
    expect(getPinLockoutMs(20)).toBe(900_000)
  })

  it('flags 30-day inactivity and formats countdown timer cleanly', () => {
    const now = Date.parse('2026-12-24T12:00:00.000Z')
    expect(needsPasswordReauth('2026-12-24T10:00:00.000Z', now)).toBe(false)
    expect(needsPasswordReauth('2026-11-24T12:00:00.000Z', now)).toBe(true)
    expect(formatCountdownMmSs(58_000)).toBe('0:58')
    expect(formatCountdownMmSs(125_000)).toBe('2:05')
  })
})
