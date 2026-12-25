import { describe, expect, it, vi } from 'vitest'
import {
  ONE_TIME_PASSWORD_WORDS,
  generateOneTimePassword,
} from '@/lib/oneTimePassword'

describe('generateOneTimePassword (Stage 3 Step 5)', () => {
  it('uses at least 256 simple words and produces word-4digits-word via crypto.getRandomValues', () => {
    expect(ONE_TIME_PASSWORD_WORDS.length).toBeGreaterThanOrEqual(256)
    expect(new Set(ONE_TIME_PASSWORD_WORDS).size).toBe(
      ONE_TIME_PASSWORD_WORDS.length,
    )

    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues')
    const seen = new Set<string>()
    for (let i = 0; i < 20; i += 1) {
      const otp = generateOneTimePassword()
      expect(otp).toMatch(/^[a-z]{3,8}-\d{4}-[a-z]{3,8}$/)
      expect(otp.length).toBeGreaterThanOrEqual(12)
      seen.add(otp)
    }
    expect(spy).toHaveBeenCalledTimes(20)
    expect(seen.size).toBeGreaterThan(15)
    spy.mockRestore()
  })
})
