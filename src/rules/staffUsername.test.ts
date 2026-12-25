import { describe, expect, it } from 'vitest'
import {
  checkUsernameAvailability,
  deriveDefaultUsername,
  isRemovingLastAdmin,
} from '@/rules/staffUsername'

describe('staffUsername & admin guard rules (Stage 3 Step 5)', () => {
  const existingStaff = [
    {
      id: 's1',
      full_name: 'Daniel Ashu',
      username: 'daniel',
      roles: ['cashier'],
      active: true,
    },
    {
      id: 's2',
      full_name: 'Victor Epie',
      username: 'victor',
      roles: ['cashier'],
      active: false,
    },
    {
      id: 's3',
      full_name: 'Helen Mbua',
      username: 'helen',
      roles: ['admin', 'viewer'],
      active: true,
    },
  ]

  it('derives lowercase default usernames from first names', () => {
    expect(deriveDefaultUsername('Agnès Limunga')).toBe('agnes')
    expect(deriveDefaultUsername('Jean-Pierre Fotso')).toBe('jean-pierre')
    expect(deriveDefaultUsername('   ')).toBe('')
  })

  it('treats deactivated staff usernames as taken and suggests a free alternative', () => {
    const activeConflict = checkUsernameAvailability(
      'daniel',
      'Daniel Kamga',
      existingStaff,
    )
    expect(activeConflict).toEqual({
      taken: true,
      ownerName: 'Daniel Ashu',
      suggestion: 'daniel.k',
    })

    const deactivatedConflict = checkUsernameAvailability(
      'victor',
      'Victor Ngwa',
      existingStaff,
    )
    expect(deactivatedConflict).toEqual({
      taken: true,
      ownerName: 'Victor Epie',
      suggestion: 'victor.n',
    })

    const free = checkUsernameAvailability(
      'grace',
      'Grace Eyong',
      existingStaff,
    )
    expect(free).toEqual({ taken: false })
  })

  it('detects removing or deactivating the last active Admin', () => {
    expect(isRemovingLastAdmin('s3', ['viewer'], true, existingStaff)).toBe(
      true,
    )
    expect(
      isRemovingLastAdmin('s3', ['admin', 'viewer'], false, existingStaff),
    ).toBe(true)
    expect(
      isRemovingLastAdmin('s3', ['admin', 'viewer'], true, existingStaff),
    ).toBe(false)
    expect(isRemovingLastAdmin('s1', ['cashier'], false, existingStaff)).toBe(
      false,
    )
  })
})
