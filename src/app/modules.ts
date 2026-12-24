import { lazy, type ComponentType } from 'react'
import {
  BarChart3,
  BedDouble,
  Calculator,
  FlaskConical,
  Package,
  Pill,
  ReceiptText,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  normalizeModuleSettings,
  type ModuleCode,
  type ModuleSettings,
} from '@/config/hospital'
import type { RoleCode } from '@/rules/permissions'

const ROUTE_LOADERS = {
  cashier: () =>
    import('@/features/cashier/CashierPage').then((m) => ({
      default: m.CashierPage,
    })),
  'close-day': () =>
    import('@/features/cashier/CloseDayPage').then((m) => ({
      default: m.CloseDayPage,
    })),
  stock: () =>
    import('@/features/inventory/StockPage').then((m) => ({
      default: m.StockPage,
    })),
  admitted: () =>
    import('@/features/patients/AdmittedPage').then((m) => ({
      default: m.AdmittedPage,
    })),
  patients: () =>
    import('@/features/patients/PatientsPage').then((m) => ({
      default: m.PatientsPage,
    })),
  try: () =>
    import('@/features/patients/TrySavingPage').then((m) => ({
      default: m.TrySavingPage,
    })),
  pharmacy: () =>
    import('@/features/pharmacy/PharmacyPage').then((m) => ({
      default: m.PharmacyPage,
    })),
  reports: () =>
    import('@/features/reports/ReportsPage').then((m) => ({
      default: m.ReportsPage,
    })),
  settings: () =>
    import('@/features/settings/SettingsPage').then((m) => ({
      default: m.SettingsPage,
    })),
} as const

export function preloadMenuRoute(subPath: string): Promise<void> {
  const loader = ROUTE_LOADERS[subPath as keyof typeof ROUTE_LOADERS]
  if (!loader) return Promise.resolve()
  const pending: Array<Promise<unknown>> = [loader()]
  // Load shared route wrappers concurrently so an opened area page never chains 2-3 RTTs
  if (subPath !== 'reports' && subPath !== 'settings') {
    pending.push(import('@/components/shared/ListPage'))
    pending.push(import('@/components/shared/EmptyState'))
  }
  return Promise.all(pending).then(() => undefined)
}

const CashierPage = lazy(ROUTE_LOADERS.cashier)
const CloseDayPage = lazy(ROUTE_LOADERS['close-day'])
const StockPage = lazy(ROUTE_LOADERS.stock)
const AdmittedPage = lazy(ROUTE_LOADERS.admitted)
const PatientsPage = lazy(ROUTE_LOADERS.patients)
const TrySavingPage = lazy(ROUTE_LOADERS.try)
const PharmacyPage = lazy(ROUTE_LOADERS.pharmacy)
const ReportsPage = lazy(ROUTE_LOADERS.reports)
const SettingsPage = lazy(ROUTE_LOADERS.settings)

export { normalizeModuleSettings, type ModuleCode, type ModuleSettings }

export interface MenuEntry {
  id: string
  module: ModuleCode
  allowedRoles: readonly RoleCode[]
  sampleOnly?: boolean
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
    path: 'cashier',
    labelKey: 'common:menu.cashier',
    Icon: ReceiptText,
    Component: CashierPage,
  },
  {
    id: 'patients',
    module: 'patients',
    allowedRoles: ['cashier'],
    path: 'patients',
    labelKey: 'common:menu.patients',
    Icon: Users,
    Component: PatientsPage,
  },
  {
    id: 'admitted',
    module: 'patients',
    allowedRoles: ['cashier'],
    path: 'admitted',
    labelKey: 'common:menu.admitted',
    Icon: BedDouble,
    Component: AdmittedPage,
  },
  {
    id: 'close-day',
    module: 'cashier',
    allowedRoles: ['cashier'],
    path: 'close-day',
    labelKey: 'common:menu.closeDay',
    Icon: Calculator,
    Component: CloseDayPage,
  },
  {
    id: 'pharmacy',
    module: 'pharmacy',
    allowedRoles: ['pharmacist'],
    path: 'pharmacy',
    labelKey: 'common:menu.pharmacy',
    Icon: Pill,
    Component: PharmacyPage,
  },
  {
    id: 'stock',
    module: 'inventory',
    allowedRoles: ['storekeeper'],
    path: 'stock',
    labelKey: 'common:menu.stock',
    Icon: Package,
    Component: StockPage,
  },
  {
    id: 'reports',
    module: 'reports',
    allowedRoles: ['viewer', 'admin'],
    path: 'reports',
    labelKey: 'common:menu.reports',
    Icon: BarChart3,
    Component: ReportsPage,
  },
  {
    id: 'settings',
    module: 'settings',
    allowedRoles: ['admin'],
    path: 'settings',
    labelKey: 'common:menu.settings',
    Icon: Settings,
    Component: SettingsPage,
  },
  {
    id: 'try',
    module: 'patients',
    allowedRoles: [],
    sampleOnly: true,
    path: 'try',
    labelKey: 'common:menu.trySaving',
    Icon: FlaskConical,
    Component: TrySavingPage,
  },
] as const

export function getEnabledMenuItems(
  settings: ModuleSettings,
  roles?: readonly string[],
  isSample = false,
): readonly MenuEntry[] {
  const normalized = normalizeModuleSettings(settings)
  return APP_MENU_ITEMS.filter((item) => {
    if (item.sampleOnly && !isSample) return false
    if (!normalized[item.module]) return false
    if (item.allowedRoles.length === 0) return true
    if (!roles || roles.length === 0) return true
    return item.allowedRoles.some((allowed) => roles.includes(allowed))
  })
}
