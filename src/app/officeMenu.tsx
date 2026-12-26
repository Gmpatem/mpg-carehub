import type { ComponentType } from 'react'
import {
  Activity,
  AlertTriangle,
  Banknote,
  Building2,
  ClipboardCheck,
  FileText,
  History,
  Home,
  Inbox,
  Monitor,
  Package,
  Radio,
  Stethoscope,
  Tag,
  Users,
} from 'lucide-react'
import type { SideMenuEntry, SideMenuItem } from '@/components/shared/SideMenu'
import type { CashHandoverReceiver } from '@/rules/permissions'

export interface OfficeMenuOptions {
  roles: readonly string[]
  hasPharmacy: boolean
  cashHandoverEnabled: boolean
  cashHandoverReceiver: CashHandoverReceiver
  hasActiveAccountant: boolean
  hasActiveTreasurer: boolean
  waitingCashCount: number
  openIssuesCount: number
  collapsedGroups: Readonly<Record<string, boolean>>
  onToggleGroup: (groupId: string) => void
  currentPath: string
  toHref: (subPath: string) => string
  onNavigate: (subPath: string) => void
  t: (key: string) => string
}

const OFFICE_ROLES = new Set(['accountant', 'treasurer', 'admin', 'viewer'])

export function hasOfficeRole(roles: readonly string[]): boolean {
  return roles.some((r) => OFFICE_ROLES.has(r))
}

export function getDefaultCollapsedGroups(
  roles: readonly string[],
): Record<string, boolean> {
  const isDirector = roles.includes('admin')
  return {
    cash: false,
    control: false,
    admin: !isDirector,
  }
}

export function readStoredMenuCollapsed(
  hospitalCode: string,
  staffId: string,
  roles: readonly string[],
): Record<string, boolean> {
  const defaults = getDefaultCollapsedGroups(roles)
  if (typeof window === 'undefined' || !staffId) return defaults
  try {
    const raw = window.localStorage.getItem(
      `mpg_menu_collapsed:${hospitalCode}:${staffId}`,
    )
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      cash: typeof parsed.cash === 'boolean' ? parsed.cash : defaults.cash,
      control:
        typeof parsed.control === 'boolean' ? parsed.control : defaults.control,
      admin: typeof parsed.admin === 'boolean' ? parsed.admin : defaults.admin,
    }
  } catch {
    return defaults
  }
}

export function writeStoredMenuCollapsed(
  hospitalCode: string,
  staffId: string,
  state: Record<string, boolean>,
): void {
  if (typeof window === 'undefined' || !staffId) return
  try {
    window.localStorage.setItem(
      `mpg_menu_collapsed:${hospitalCode}:${staffId}`,
      JSON.stringify(state),
    )
  } catch {
    // Ignore storage quota errors
  }
}

interface RawItemDef {
  id: string
  subPath: string
  labelKey: string
  Icon: ComponentType
  badge?: number
  matchPrefixes?: readonly string[]
}

export function buildOfficeMenuEntries(
  opts: OfficeMenuOptions,
): SideMenuEntry[] {
  const {
    roles,
    hasPharmacy,
    cashHandoverEnabled,
    cashHandoverReceiver,
    hasActiveAccountant,
    hasActiveTreasurer,
    waitingCashCount,
    openIssuesCount,
    collapsedGroups,
    onToggleGroup,
    currentPath,
    toHref,
    onNavigate,
    t,
  } = opts

  const isDirector = roles.includes('admin')
  const isAccountant = roles.includes('accountant')
  const isTreasurer = roles.includes('treasurer')
  const isViewer = roles.includes('viewer')
  const hasAdminGroup = isDirector || isAccountant || isTreasurer
  const hasFullControl = isDirector || isAccountant || isViewer

  const canAccountantReceive =
    cashHandoverEnabled &&
    isAccountant &&
    (cashHandoverReceiver === 'accountant' ||
      cashHandoverReceiver === 'both' ||
      (cashHandoverReceiver === 'treasurer' && !hasActiveTreasurer))

  const canTreasurerReceive =
    cashHandoverEnabled &&
    isTreasurer &&
    (cashHandoverReceiver === 'treasurer' ||
      cashHandoverReceiver === 'both' ||
      (cashHandoverReceiver === 'accountant' && !hasActiveAccountant))

  // Director sees "To receive" in menu ONLY while no active Accountant or Treasurer can receive.
  const canDirectorReceiveInMenu =
    cashHandoverEnabled &&
    isDirector &&
    !hasActiveAccountant &&
    !hasActiveTreasurer

  const showToReceive =
    canAccountantReceive || canTreasurerReceive || canDirectorReceiveInMenu

  const cleanCurrent = currentPath.replace(/\/+$/, '')
  const makeItem = (def: RawItemDef): SideMenuItem => {
    const href = toHref(def.subPath)
    const cleanHref = href.replace(/\/+$/, '')
    const prefixes = def.matchPrefixes ?? [cleanHref]
    const active = prefixes.some((p) => {
      const cp = toHref(p).replace(/\/+$/, '')
      const target = p.startsWith('/') ? p.replace(/\/+$/, '') : cp
      return cleanCurrent === target || cleanCurrent.startsWith(`${target}/`)
    })
    const Icon = def.Icon
    return {
      id: def.id,
      label: t(def.labelKey),
      icon: <Icon />,
      badge: def.badge && def.badge > 0 ? def.badge : undefined,
      active,
      href,
      onSelect: () => onNavigate(def.subPath),
    }
  }

  const seen = new Set<string>()
  const dedupe = (defs: RawItemDef[]): SideMenuItem[] => {
    const out: SideMenuItem[] = []
    for (const d of defs) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      out.push(makeItem(d))
    }
    return out
  }

  const topItems = dedupe([
    {
      id: 'office-home',
      subPath: 'reports/overview',
      labelKey: 'common:menu.home',
      Icon: Home,
      matchPrefixes: [toHref('reports'), toHref('reports/overview')],
    },
    {
      id: 'office-live',
      subPath: 'reports/live',
      labelKey: 'common:menu.live',
      Icon: Radio,
    },
  ])
  // Fix exact match for /reports so subpages don't highlight Home
  const homeItem = topItems[0]
  if (homeItem) {
    const reportsRoot = toHref('reports').replace(/\/+$/, '')
    const overviewPath = toHref('reports/overview').replace(/\/+$/, '')
    homeItem.active =
      cleanCurrent === reportsRoot || cleanCurrent === overviewPath
  }

  const cashDefs: RawItemDef[] = []
  if (showToReceive) {
    cashDefs.push({
      id: 'office-to-receive',
      subPath: 'reports/to-receive',
      labelKey: 'common:menu.toReceive',
      Icon: Inbox,
      badge: waitingCashCount,
    })
  }
  cashDefs.push(
    {
      id: 'office-closings',
      subPath: 'reports/closings',
      labelKey: 'common:menu.shiftReports',
      Icon: FileText,
    },
    {
      id: 'office-money',
      subPath: 'reports/money',
      labelKey: 'common:menu.dayReports',
      Icon: Banknote,
    },
    {
      id: 'office-debts',
      subPath: 'reports/debts',
      labelKey: 'common:menu.debts',
      Icon: Activity,
    },
  )

  const controlDefs: RawItemDef[] = []
  if (hasFullControl) {
    if (hasPharmacy) {
      controlDefs.push(
        {
          id: 'office-stock',
          subPath: 'reports/stock',
          labelKey: 'common:menu.stockReport',
          Icon: Package,
        },
        {
          id: 'office-stock-checks',
          subPath: 'reports/stock-checks',
          labelKey: 'common:menu.stockChecks',
          Icon: ClipboardCheck,
        },
      )
    }
    controlDefs.push({
      id: 'office-activity',
      subPath: 'reports/activity',
      labelKey: 'common:menu.activity',
      Icon: History,
    })
  }
  controlDefs.push({
    id: 'office-issues',
    subPath: 'reports/issues',
    labelKey: 'common:menu.toCheck',
    Icon: AlertTriangle,
    badge: openIssuesCount,
  })

  const entries: SideMenuEntry[] = [
    ...topItems.map((item) => ({ kind: 'item' as const, item })),
    {
      kind: 'group',
      group: {
        id: 'cash',
        label: t('common:menu.groupCash'),
        items: dedupe(cashDefs),
        collapsed: Boolean(collapsedGroups.cash),
        onToggle: () => onToggleGroup('cash'),
      },
    },
    {
      kind: 'group',
      group: {
        id: 'control',
        label: hasFullControl
          ? t('common:menu.groupStockAndControl')
          : t('common:menu.groupControl'),
        items: dedupe(controlDefs),
        collapsed: Boolean(collapsedGroups.control),
        onToggle: () => onToggleGroup('control'),
      },
    },
  ]

  if (hasAdminGroup) {
    const adminDefs: RawItemDef[] = [
      ...(hasPharmacy
        ? [
            {
              id: 'office-prices',
              subPath: 'settings/prices',
              labelKey: 'common:menu.prices',
              Icon: Tag,
              matchPrefixes: [
                toHref('settings/prices'),
                toHref('reports/missing-prices'),
              ],
            },
          ]
        : []),
      {
        id: 'office-staff',
        subPath: 'settings/staff',
        labelKey: 'common:menu.staff',
        Icon: Users,
      },
      {
        id: 'office-catalog',
        subPath: 'settings/services',
        labelKey: 'common:menu.servicesAndDrugs',
        Icon: Stethoscope,
        matchPrefixes: [
          toHref('settings/services'),
          toHref('settings/drugs'),
          toHref('settings/products'),
        ],
      },
      {
        id: 'office-computers',
        subPath: 'settings/computers',
        labelKey: 'common:menu.computers',
        Icon: Monitor,
      },
      {
        id: 'office-hospital',
        subPath: 'settings/hospital',
        labelKey: 'common:menu.hospital',
        Icon: Building2,
        matchPrefixes: [
          toHref('settings/hospital'),
          toHref('settings/about'),
        ],
      },
    ]
    entries.push({
      kind: 'group',
      group: {
        id: 'admin',
        label: t('common:menu.groupAdmin'),
        items: dedupe(adminDefs),
        collapsed: Boolean(collapsedGroups.admin),
        onToggle: () => onToggleGroup('admin'),
      },
    })
  }

  return entries
}