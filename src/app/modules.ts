import type { ComponentType } from 'react'
import {
  BarChart3,
  Bed,
  Wallet,
  Package,
  Pill,
  ReceiptText,
  Settings,
  Smartphone,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  normalizeModuleSettings,
  type ModuleCode,
  type ModuleSettings,
} from '@/config/hospital'
import { ensureI18nNamespaces } from '@/i18n'
import { loadWithRetry, retryableLazy } from '@/lib/lazyWithRetry'
import { roleAllowsAction, type RoleCode } from '@/rules/permissions'

const ROUTE_HANDLES = {
  cashier: retryableLazy(() =>
    import('@/features/cashier/CashierPage').then((m) => ({
      default: m.CashierPage,
    })),
  ),
  'close-day': retryableLazy(() =>
    import('@/app/CloseShiftRoute').then((m) => ({
      default: m.CloseShiftRoute,
    })),
  ),
  stock: retryableLazy(() =>
    import('@/features/inventory/StockPage').then((m) => ({
      default: m.StockPage,
    })),
  ),
  admitted: retryableLazy(() =>
    import('@/features/cashier/AdmittedPage').then((m) => ({
      default: m.AdmittedPage,
    })),
  ),
  patients: retryableLazy(() =>
    import('@/features/patients/PatientsPage').then((m) => ({
      default: m.PatientsPage,
    })),
  ),
  pharmacy: retryableLazy(() =>
    import('@/app/PharmacyRoute').then((m) => ({
      default: m.PharmacyRoute,
    })),
  ),
  reports: retryableLazy(() =>
    import('@/features/reports/ReportsPage').then((m) => ({
      default: m.ReportsPage,
    })),
  ),
  settings: retryableLazy(() =>
    import('@/features/settings/SettingsPage').then((m) => ({
      default: m.SettingsPage,
    })),
  ),
  'test-phone': retryableLazy(() =>
    import('@/features/cashier/TestPhonePage').then((m) => ({
      default: m.TestPhonePage,
    })),
  ),
} as const

export function preloadMenuRoute(subPath: string): Promise<void> {
  const rootPath = subPath.replace(/^\/+|\/+$/g, '').split('/')[0] ?? ''
  const handle = ROUTE_HANDLES[rootPath as keyof typeof ROUTE_HANDLES]
  if (!handle) return Promise.resolve()
  const pending: Array<Promise<unknown>> = [handle.preload()]
  if (rootPath === 'patients' || rootPath === 'admitted') {
    pending.push(
      loadWithRetry(() => ensureI18nNamespaces(['patients', 'cashier'])),
    )
  } else if (rootPath === 'settings') {
    pending.push(
      loadWithRetry(() => ensureI18nNamespaces(['settings', 'inventory'])),
    )
  } else if (rootPath === 'close-day') {
    pending.push(
      loadWithRetry(() =>
        ensureI18nNamespaces(['cashier', 'patients', 'pharmacy']),
      ),
    )
  } else if (rootPath === 'cashier') {
    pending.push(
      loadWithRetry(() => ensureI18nNamespaces(['cashier', 'patients'])),
    )
  } else if (rootPath === 'pharmacy') {
    pending.push(
      loadWithRetry(() =>
        ensureI18nNamespaces(['pharmacy', 'cashier', 'inventory', 'patients']),
      ),
    )
  } else if (rootPath === 'stock') {
    pending.push(loadWithRetry(() => ensureI18nNamespaces(['inventory'])))
  } else if (rootPath === 'reports') {
    pending.push(
      loadWithRetry(() => ensureI18nNamespaces(['reports', 'cashier'])),
    )
  }
  // Load shared route wrappers concurrently so an opened area page never chains 2-3 RTTs
  if (rootPath !== 'reports' && rootPath !== 'settings') {
    pending.push(loadWithRetry(() => import('@/components/shared/ListPage')))
    pending.push(loadWithRetry(() => import('@/components/shared/EmptyState')))
  }
  return Promise.all(pending)
    .then(() => undefined)
    .catch(() => undefined)
}

const PRELOAD_ROUTE_ORDER: ReadonlyArray<keyof typeof ROUTE_HANDLES> = [
  'cashier',
  'patients',
  'admitted',
  'close-day',
  'pharmacy',
  'stock',
  'reports',
  'settings',
]

export async function preloadAllRouteModulesSequentially(
  shouldPause: () => boolean,
  waitIdleStep: () => Promise<boolean>,
): Promise<void> {
  const steps: Array<() => Promise<unknown>> = [
    () => loadWithRetry(() => import('@/components/shared/ListPage'), 2),
    () => loadWithRetry(() => import('@/components/shared/EmptyState'), 2),
    () =>
      loadWithRetry(
        () =>
          ensureI18nNamespaces([
            'patients',
            'settings',
            'cashier',
            'pharmacy',
            'inventory',
            'reports',
          ]),
        2,
      ),
    ...PRELOAD_ROUTE_ORDER.map((k) => () => ROUTE_HANDLES[k].preload()),
    () => loadWithRetry(() => import('@/sync/ops/op.set_aside'), 2),
  ]
  for (const step of steps) {
    const ok = await waitIdleStep()
    if (!ok) return
    while (shouldPause()) {
      await new Promise((r) => setTimeout(r, 400))
      if (shouldPause()) continue
      if (!(await waitIdleStep())) return
    }
    if (shouldPause()) continue
    await step().catch(() => undefined)
  }
}

const CashierPage = ROUTE_HANDLES.cashier.Component
const CloseShiftRoute = ROUTE_HANDLES['close-day'].Component
const StockPage = ROUTE_HANDLES.stock.Component
const AdmittedPage = ROUTE_HANDLES.admitted.Component
const PatientsPage = ROUTE_HANDLES.patients.Component
const PharmacyPage = ROUTE_HANDLES.pharmacy.Component
const ReportsPage = ROUTE_HANDLES.reports.Component
const SettingsPage = ROUTE_HANDLES.settings.Component
const TestPhonePage = ROUTE_HANDLES['test-phone'].Component

export { normalizeModuleSettings, type ModuleCode, type ModuleSettings }

export interface MenuEntry {
  id: string
  module: ModuleCode
  allowedRoles: readonly RoleCode[]
  sampleOnly?: boolean
  hasNestedRoutes?: boolean
  path: string
  labelKey: string
  Icon: LucideIcon
  Component: ComponentType
}

export const APP_MENU_ITEMS: readonly MenuEntry[] = [
  {
    id: 'cashier',
    module: 'cashier',
    allowedRoles: ['cashier'],
    hasNestedRoutes: true,
    path: 'cashier',
    labelKey: 'common:menu.cashier',
    Icon: ReceiptText,
    Component: CashierPage,
  },
  {
    id: 'patients',
    module: 'patients',
    allowedRoles: ['cashier'],
    hasNestedRoutes: true,
    path: 'patients',
    labelKey: 'common:menu.patients',
    Icon: Users,
    Component: PatientsPage,
  },
  {
    id: 'admitted',
    module: 'patients',
    allowedRoles: ['cashier', 'pharmacist'],
    hasNestedRoutes: true,
    path: 'admitted',
    labelKey: 'common:menu.admitted',
    Icon: Bed,
    Component: AdmittedPage,
  },
  {
    id: 'close-day',
    module: 'cashier',
    allowedRoles: ['cashier', 'pharmacist'],
    path: 'close-day',
    labelKey: 'common:menu.closeDay',
    Icon: Wallet,
    Component: CloseShiftRoute,
  },
  {
    id: 'pharmacy',
    module: 'pharmacy',
    allowedRoles: ['pharmacist'],
    hasNestedRoutes: true,
    path: 'pharmacy',
    labelKey: 'common:menu.pharmacy',
    Icon: Pill,
    Component: PharmacyPage,
  },
  {
    id: 'stock',
    module: 'inventory',
    allowedRoles: ['storekeeper'],
    hasNestedRoutes: true,
    path: 'stock',
    labelKey: 'common:menu.stock',
    Icon: Package,
    Component: StockPage,
  },
  {
    id: 'reports',
    module: 'reports',
    allowedRoles: ['viewer', 'accountant', 'treasurer', 'admin'],
    hasNestedRoutes: true,
    path: 'reports',
    labelKey: 'common:menu.reports',
    Icon: BarChart3,
    Component: ReportsPage,
  },
  {
    id: 'settings',
    module: 'settings',
    allowedRoles: ['admin', 'accountant', 'treasurer'],
    hasNestedRoutes: true,
    path: 'settings',
    labelKey: 'common:menu.settings',
    Icon: Settings,
    Component: SettingsPage,
  },
  {
    id: 'test-phone',
    module: 'cashier',
    allowedRoles: ['cashier', 'admin'],
    sampleOnly: true,
    path: 'test-phone',
    labelKey: 'common:menu.testPhone',
    Icon: Smartphone,
    Component: TestPhonePage,
  },
] as const

export function getEnabledMenuItems(
  settings: ModuleSettings,
  roles?: readonly string[],
  isSample = false,
): readonly MenuEntry[] {
  const normalized = normalizeModuleSettings(settings)
  const items = APP_MENU_ITEMS.filter((item) => {
    if (item.sampleOnly && !isSample) return false
    if (!normalized[item.module]) return false
    if (item.allowedRoles.length === 0) return true
    if (!roles || roles.length === 0) return true
    return item.allowedRoles.some((allowed) => roles.includes(allowed))
  })
  // For pharmacists without cashier role, show Pharmacy before Admitted
  if (roles?.includes('pharmacist') && !roles.includes('cashier')) {
    const pharm = items.find((i) => i.id === 'pharmacy')
    const rest = items.filter((i) => i.id !== 'pharmacy')
    return pharm ? [pharm, ...rest] : items
  }
  return items
}

export function isSubPathAllowedForMenu(
  subPath: string,
  allowedMenu: readonly MenuEntry[],
  roles?: readonly string[],
): boolean {
  const clean = subPath.replace(/^\/+|\/+$/g, '')
  if (!clean) return false
  if (
    roles &&
    roles.length > 0 &&
    clean === 'stock/count' &&
    roleAllowsAction(roles, 'stock.count')
  ) {
    return true
  }
  if (
    roles &&
    roles.length > 0 &&
    roleAllowsAction(roles, 'reports.view') &&
    (clean.startsWith('stock/product/') ||
      clean.startsWith('stock/deliveries/') ||
      clean.startsWith('cashier/bill/') ||
      clean.startsWith('pharmacy/dispense/'))
  ) {
    return true
  }
  return allowedMenu.some((item) =>
    item.hasNestedRoutes
      ? clean === item.path || clean.startsWith(`${item.path}/`)
      : clean === item.path,
  )
}
