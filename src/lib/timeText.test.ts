import { describe, expect, it } from 'vitest'
import { isFullTime, timeTextFrom } from '@/lib/timeText'

describe('time as text', () => {
  it('puts the colon in while a person types', () => {
    expect(['0', '09', '091', '09:15'].map(timeTextFrom)).toEqual([
      '0',
      '09',
      '09:1',
      '09:15',
    ])
    expect(timeTextFrom('0915')).toBe('09:15')
    expect(timeTextFrom('915')).toBe('09:15')
    expect(timeTextFrom('9:15')).toBe('09:15')
    expect(timeTextFrom('9h15')).toBe('09:15')
    expect(timeTextFrom('2230')).toBe('22:30')
  })

  it('lets a person delete back over the colon', () => {
    expect(timeTextFrom('09:1')).toBe('9:1'.padStart(4, '0'))
    expect(timeTextFrom('09:')).toBe('09:')
    expect(timeTextFrom('09')).toBe('09')
  })

  it('takes only real times of the day', () => {
    expect(isFullTime('00:00')).toBe(true)
    expect(isFullTime('23:59')).toBe(true)
    expect(isFullTime('24:00')).toBe(false)
    expect(isFullTime('12:60')).toBe(false)
    expect(isFullTime('9:15')).toBe(false)
    expect(isFullTime('')).toBe(false)
  })
})
