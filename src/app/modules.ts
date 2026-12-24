import type { ComponentType } from 'react'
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
import { CashierPage } from '@/features/cashier/CashierPage'
import { CloseDayPage } from '@/features/cashier/CloseDayPage'
import { StockPage } from '@/features/inventory/StockPage'
import { AdmittedPage } from '@/features/patients/AdmittedPage'
import { PatientsPage } from '@/features/patients/PatientsPage'
import { TrySavingPage } from '@/features/patients/TrySavingPage'
import { PharmacyPage } from '@/features/pharmacy/PharmacyPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'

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
