import type { ComponentType } from 'react'
import {
  BarChart3,
  BedDouble,
  Calculator,
  Package,
  Pill,
  ReceiptText,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { CashierPage } from '@/features/cashier/CashierPage'
import { CloseDayPage } from '@/features/cashier/CloseDayPage'
import { StockPage } from '@/features/inventory/StockPage'
import { AdmittedPage } from '@/features/patients/AdmittedPage'
import { PatientsPage } from '@/features/patients/PatientsPage'
import { PharmacyPage } from '@/features/pharmacy/PharmacyPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'

export type ModuleCode =
  'cashier' | 'patients' | 'pharmacy' | 'inventory' | 'reports' | 'settings'

export type ModuleSettings = Record<ModuleCode, boolean>

/** Toggle pharmacy and inventory together here. */
const HAS_PHARMACY = true

export const DEFAULT_MODULES: ModuleSettings = {
  cashier: true,
  patients: true,
  pharmacy: HAS_PHARMACY,
  inventory: HAS_PHARMACY,
  reports: true,
  settings: true,
}

export function normalizeModuleSettings(
  settings: ModuleSettings = DEFAULT_MODULES,
): ModuleSettings {
  const hasPharmacy = Boolean(settings.pharmacy && settings.inventory)
  return {
    cashier: true,
    patients: true,
    pharmacy: hasPharmacy,
    inventory: hasPharmacy,
    reports: true,
    settings: true,
  }
}

export interface MenuEntry {
  id: string
  module: ModuleCode
  path: string
  labelKey: string
  Icon: LucideIcon
  Component: ComponentType
}

export const APP_MENU_ITEMS: readonly MenuEntry[] = [
  {
    id: 'cashier',
    module: 'cashier',
    path: 'cashier',
    labelKey: 'common:menu.cashier',
    Icon: ReceiptText,
    Component: CashierPage,
  },
  {
    id: 'patients',
    module: 'patients',
    path: 'patients',
    labelKey: 'common:menu.patients',
    Icon: Users,
    Component: PatientsPage,
  },
  {
    id: 'admitted',
    module: 'patients',
    path: 'admitted',
    labelKey: 'common:menu.admitted',
    Icon: BedDouble,
    Component: AdmittedPage,
  },
  {
    id: 'close-day',
    module: 'cashier',
    path: 'close-day',
    labelKey: 'common:menu.closeDay',
    Icon: Calculator,
    Component: CloseDayPage,
  },
  {
    id: 'pharmacy',
    module: 'pharmacy',
    path: 'pharmacy',
    labelKey: 'common:menu.pharmacy',
    Icon: Pill,
    Component: PharmacyPage,
  },
  {
    id: 'stock',
    module: 'inventory',
    path: 'stock',
    labelKey: 'common:menu.stock',
    Icon: Package,
    Component: StockPage,
  },
  {
    id: 'reports',
    module: 'reports',
    path: 'reports',
    labelKey: 'common:menu.reports',
    Icon: BarChart3,
    Component: ReportsPage,
  },
  {
    id: 'settings',
    module: 'settings',
    path: 'settings',
    labelKey: 'common:menu.settings',
    Icon: Settings,
    Component: SettingsPage,
  },
] as const

export function getEnabledMenuItems(
  settings: ModuleSettings = DEFAULT_MODULES,
): readonly MenuEntry[] {
  const normalized = normalizeModuleSettings(settings)
  return APP_MENU_ITEMS.filter((item) => normalized[item.module])
}
