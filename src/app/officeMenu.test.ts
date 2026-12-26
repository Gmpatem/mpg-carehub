import { describe, expect, it } from 'vitest'
import {
  APP_MENU_ITEMS,
  getEnabledMenuItems,
  isSubPathAllowedForMenu,
} from '@/app/modules'
import {
  buildOfficeMenuEntries,
  getDefaultCollapsedGroups,
  hasOfficeRole,
} from '@/app/officeMenu'
import type { SideMenuEntry } from '@/components/shared/SideMenu'

function flattenIds(entries: readonly SideMenuEntry[]): string[] {
  const ids: string[] = []
  for (const e of entries) {
    if (e.kind === 'item') ids.push(e.item.id)
    else ids.push(...e.group.items.map((i) => i.id))
  }
  return ids
}

const ALL_MODULES = {
  cashier: true,
  patients: true,
  pharmacy: true,
  inventory: true,
  reports: true,
  settings: true,
}

const BASE_OPTS = {
  hasPharmacy: true,
  cashHandoverEnabled: true,
  cashHandoverReceiver: 'accountant' as const,
  hasActiveAccountant: true,
  hasActiveTreasurer: true,
  waitingCashCount: 2,
  openIssuesCount: 3,
  collapsedGroups: {},
  onToggleGroup: () => undefined,
  currentPath: '/h/palm/reports/overview',
  toHref: (s: string) => `/h/palm/${s}`,
  onNavigate: () => undefined,
  t: (k: string) => k,
}

describe('officeMenu (#10)', () => {
  it('recognizes office roles accurately', () => {
    expect(hasOfficeRole(['cashier'])).toBe(false)
    expect(hasOfficeRole(['pharmacist'])).toBe(false)
    expect(hasOfficeRole(['storekeeper'])).toBe(false)
    expect(hasOfficeRole(['accountant'])).toBe(true)
    expect(hasOfficeRole(['treasurer'])).toBe(true)
    expect(hasOfficeRole(['admin'])).toBe(true)
    expect(hasOfficeRole(['viewer'])).toBe(true)
  })

  it('keeps Administration open for Director and folded for Accountant and Treasurer', () => {
    expect(getDefaultCollapsedGroups(['admin']).admin).toBe(false)
    expect(getDefaultCollapsedGroups(['accountant']).admin).toBe(true)
    expect(getDefaultCollapsedGroups(['treasurer']).admin).toBe(true)
  })

  it('builds exact menu items for Accountant, Treasurer, Director, and Viewer', () => {
    const acc = buildOfficeMenuEntries({ ...BASE_OPTS, roles: ['accountant'] })
    const accIds = flattenIds(acc)
    expect(accIds).toContain('office-to-receive')
    expect(accIds).toContain('office-stock')
    expect(accIds).toContain('office-stock-checks')
    expect(accIds).toContain('office-activity')
    expect(accIds).toContain('office-catalog')
    expect(
      acc.find((e) => e.kind === 'group' && e.group.id === 'control')?.kind,
    ).toBe('group')

    const tr = buildOfficeMenuEntries({ ...BASE_OPTS, roles: ['treasurer'] })
    const trIds = flattenIds(tr)
    expect(trIds).not.toContain('office-to-receive')
    expect(trIds).not.toContain('office-stock')
    expect(trIds).not.toContain('office-stock-checks')
    expect(trIds).not.toContain('office-activity')
    expect(trIds).toContain('office-issues')
    expect(trIds).toContain('office-catalog')
    const trControl = tr.find(
      (e) => e.kind === 'group' && e.group.id === 'control',
    )
    expect(
      trControl && trControl.kind === 'group' && trControl.group.label,
    ).toBe('common:menu.groupControl')

    // Director sees NO "To receive" while an active Accountant exists
    const dirWithAcc = buildOfficeMenuEntries({
      ...BASE_OPTS,
      roles: ['admin'],
    })
    expect(flattenIds(dirWithAcc)).not.toContain('office-to-receive')
    expect(flattenIds(dirWithAcc)).toContain('office-catalog')

    // Director sees "To receive" when NO active Accountant or Treasurer exists
    const dirAlone = buildOfficeMenuEntries({
      ...BASE_OPTS,
      roles: ['admin'],
      hasActiveAccountant: false,
      hasActiveTreasurer: false,
    })
    expect(flattenIds(dirAlone)).toContain('office-to-receive')

    // Viewer has NO Administration group
    const viewer = buildOfficeMenuEntries({ ...BASE_OPTS, roles: ['viewer'] })
    const viewerIds = flattenIds(viewer)
    expect(viewerIds).toContain('office-stock')
    expect(viewerIds).toContain('office-issues')
    expect(viewerIds).not.toContain('office-catalog')
    expect(viewerIds).not.toContain('office-staff')
    expect(viewerIds).not.toContain('office-prices')
  })

  it('deduplicates items for dual-role users', () => {
    const dual = buildOfficeMenuEntries({
      ...BASE_OPTS,
      roles: ['accountant', 'treasurer', 'admin'],
    })
    const ids = flattenIds(dual)
    expect(ids.length).toBe(new Set(ids).size)
  })

  it('enforces allowed and refused routes across all 7 roles', () => {
    const menuFor = (roles: string[]) =>
      getEnabledMenuItems(ALL_MODULES, roles, false)

    // Cashier
    const cashierMenu = menuFor(['cashier'])
    expect(isSubPathAllowedForMenu('cashier', cashierMenu, ['cashier'])).toBe(
      true,
    )
    expect(isSubPathAllowedForMenu('reports', cashierMenu, ['cashier'])).toBe(
      false,
    )
    expect(
      isSubPathAllowedForMenu('settings/staff', cashierMenu, ['cashier']),
    ).toBe(false)

    // Pharmacist
    const pharmMenu = menuFor(['pharmacist'])
    expect(isSubPathAllowedForMenu('pharmacy', pharmMenu, ['pharmacist'])).toBe(
      true,
    )
    expect(
      isSubPathAllowedForMenu('reports/overview', pharmMenu, ['pharmacist']),
    ).toBe(false)
    expect(
      isSubPathAllowedForMenu('settings/hospital', pharmMenu, ['pharmacist']),
    ).toBe(false)

    // Storekeeper
    const storeMenu = menuFor(['storekeeper'])
    expect(isSubPathAllowedForMenu('stock', storeMenu, ['storekeeper'])).toBe(
      true,
    )
    expect(isSubPathAllowedForMenu('cashier', storeMenu, ['storekeeper'])).toBe(
      false,
    )
    expect(
      isSubPathAllowedForMenu('settings/prices', storeMenu, ['storekeeper']),
    ).toBe(false)

    // Viewer
    const viewerMenu = menuFor(['viewer'])
    expect(
      isSubPathAllowedForMenu('reports/overview', viewerMenu, ['viewer']),
    ).toBe(true)
    expect(
      isSubPathAllowedForMenu('reports/stock', viewerMenu, ['viewer']),
    ).toBe(true)
    expect(isSubPathAllowedForMenu('settings', viewerMenu, ['viewer'])).toBe(
      false,
    )
    expect(
      isSubPathAllowedForMenu('settings/staff', viewerMenu, ['viewer']),
    ).toBe(false)
    expect(isSubPathAllowedForMenu('cashier', viewerMenu, ['viewer'])).toBe(
      false,
    )

    // Accountant, Treasurer, Director all reach reports/* and settings/*
    for (const r of ['accountant', 'treasurer', 'admin']) {
      const m = menuFor([r])
      expect(isSubPathAllowedForMenu('reports/overview', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('reports/stock', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/prices', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/staff', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/services', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/drugs', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/computers', m, [r])).toBe(true)
      expect(isSubPathAllowedForMenu('settings/hospital', m, [r])).toBe(true)
    }

    // Sanity: APP_MENU_ITEMS keeps settings nested
    const settingsItem = APP_MENU_ITEMS.find((i) => i.id === 'settings')
    expect(settingsItem?.hasNestedRoutes).toBe(true)
  })
})
