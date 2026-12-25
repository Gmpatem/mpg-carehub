import { describe, expect, it } from 'vitest'
import {
  getAvailableDepartments,
  getDefaultDepartmentForRoles,
  getNextFreeComputerName,
  resolveLandingSubPath,
} from '@/rules/computerSetup'

describe('Stage 2b Step 7: computer setup rules', () => {
  it('filters departments by pharmacy capability and picks default from roles', () => {
    expect(getAvailableDepartments(true)).toEqual([
      'cashier',
      'pharmacy',
      'store',
      'office',
    ])
    expect(getAvailableDepartments(false)).toEqual(['cashier', 'office'])

    expect(getDefaultDepartmentForRoles(['pharmacist'], true)).toBe('pharmacy')
    expect(getDefaultDepartmentForRoles(['storekeeper'], true)).toBe('store')
    expect(getDefaultDepartmentForRoles(['admin'], true)).toBe('office')
    expect(getDefaultDepartmentForRoles(['cashier', 'admin'], true)).toBe(
      'cashier',
    )
    expect(getDefaultDepartmentForRoles(['pharmacist'], false)).toBe('cashier')
  })

  it('picks the next free numbered computer name case-insensitively', () => {
    expect(getNextFreeComputerName('Cashier', [])).toBe('Cashier 1')
    expect(
      getNextFreeComputerName('Cashier', [
        { label: 'cashier 1' },
        { label: 'Pharmacy 1' },
      ]),
    ).toBe('Cashier 2')
    expect(
      getNextFreeComputerName('Cashier', [
        { label: 'Cashier 1' },
        { label: 'Cashier 3' },
      ]),
    ).toBe('Cashier 2')
  })

  it('opens the computer department if the person roles allow it, otherwise first menu item', () => {
    const cashierMenu = [
      { module: 'cashier' as const, path: 'cashier' },
      { module: 'patients' as const, path: 'patients' },
      { module: 'patients' as const, path: 'admitted' },
      { module: 'cashier' as const, path: 'close-day' },
    ]
    const pharmacyMenu = [{ module: 'pharmacy' as const, path: 'pharmacy' }]
    const adminMenu = [
      { module: 'reports' as const, path: 'reports' },
      { module: 'settings' as const, path: 'settings' },
    ]

    expect(resolveLandingSubPath('pharmacy', pharmacyMenu)).toBe('pharmacy')
    expect(resolveLandingSubPath('pharmacy', cashierMenu)).toBe('cashier')
    expect(resolveLandingSubPath('office', adminMenu)).toBe('settings')
    expect(resolveLandingSubPath('cashier', adminMenu)).toBe('reports')
  })
})
