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

export interface AppModule {
  id: string
  path: string
  enabled: boolean
  labelKey: string
  Icon: LucideIcon
  Component: ComponentType
}

export const APP_MODULES: readonly AppModule[] = [
  {
    id: 'cashier',
    path: 'cashier',
    enabled: true,
    labelKey: 'common:menu.cashier',
    Icon: ReceiptText,
    Component: CashierPage,
  },
  {
    id: 'patients',
    path: 'patients',
    enabled: true,
    labelKey: 'common:menu.patients',
    Icon: Users,
    Component: PatientsPage,
  },
  {
    id: 'admitted',
    path: 'admitted',
    enabled: true,
    labelKey: 'common:menu.admitted',
    Icon: BedDouble,
    Component: AdmittedPage,
  },
  {
    id: 'close-day',
    path: 'close-day',
    enabled: true,
    labelKey: 'common:menu.closeDay',
    Icon: Calculator,
    Component: CloseDayPage,
  },
  {
    id: 'pharmacy',
    path: 'pharmacy',
    enabled: true,
    labelKey: 'common:menu.pharmacy',
    Icon: Pill,
    Component: PharmacyPage,
  },
  {
    id: 'stock',
    path: 'stock',
    enabled: true,
    labelKey: 'common:menu.stock',
    Icon: Package,
    Component: StockPage,
  },
  {
    id: 'reports',
    path: 'reports',
    enabled: true,
    labelKey: 'common:menu.reports',
    Icon: BarChart3,
    Component: ReportsPage,
  },
  {
    id: 'settings',
    path: 'settings',
    enabled: true,
    labelKey: 'common:menu.settings',
    Icon: Settings,
    Component: SettingsPage,
  },
] as const

export function getEnabledModules(
  modules: readonly AppModule[] = APP_MODULES,
): readonly AppModule[] {
  return modules.filter((mod) => mod.enabled)
}
