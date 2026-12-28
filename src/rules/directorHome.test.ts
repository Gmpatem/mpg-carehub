import { describe, expect, it } from 'vitest'
import { directorOverview } from '@/rules/directorHome'
import { filteredOfficeStaff } from '@/rules/officeStaff'

describe('Director overview', () => {
  it('compares the existing report totals and combines missing-price counts', () => {
    expect(directorOverview(659000, 580000, 2, 3)).toEqual({
      difference: 79000,
      comparisonAmount: 79000,
      missingPrices: 5,
    })
    expect(directorOverview(0, 8000, 0, 0).comparisonAmount).toBe(8000)
    expect(directorOverview(0, 0, 0, 0).difference).toBe(0)
  })
  it('filters status independently of role and search without modifying identity rows', () => {
    const rows = [
      {
        full_name: 'Test One',
        username: 'one',
        roles: ['cashier'],
        active: true,
        must_change_password: false,
      },
      {
        full_name: 'Test Two',
        username: 'two',
        roles: ['cashier'],
        active: true,
        must_change_password: true,
      },
      {
        full_name: 'Test Three',
        username: 'three',
        roles: ['admin'],
        active: false,
        must_change_password: false,
      },
    ]
    expect(filteredOfficeStaff(rows, '', 'cashier', 'active')).toEqual([
      rows[0],
    ])
    expect(filteredOfficeStaff(rows, 'TEST', 'all', 'first_login')).toEqual([
      rows[1],
    ])
    expect(filteredOfficeStaff(rows, 'three', 'office', 'deactivated')).toEqual(
      [rows[2]],
    )
    expect(filteredOfficeStaff(rows, '', 'admin', 'active')).toEqual([])
    expect(rows).toHaveLength(3)
  })
})
