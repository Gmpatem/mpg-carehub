import type { RoleCode } from '@/rules/permissions'

export type NotificationKind =
  | 'stock_sent'
  | 'stock_request_closed'
  | 'stock_request_opened'
  | 'transfer_confirm_diff'
  | 'pharmacy_new_list'
  | 'pharmacy_drugs_to_give'
  | 'emergency_visit'
  | 'patient_admitted'
  | 'payment_for_drugs'
  | 'payment_request_result'
  | 'cash_shift_closed'
  | 'cash_received_for_cashier'
  | 'cash_received_by_admin'
  | 'pharmacy_shift_closed'
  | 'day_report_ready'
  | 'issue_to_check'
  | 'price_missing'
  | 'price_first'
  | 'price_list_waiting'
  | 'price_list_decided'
  | 'staff_request_waiting'
  | 'staff_approved_away'
  | 'staff_request_answered'
  | 'own_op_refused'

export type NotificationTone = 'ok' | 'warn' | 'bad' | 'info' | 'main'

export interface NotificationKindSpec {
  kind: NotificationKind
  /** Default roles that receive this notification (empty means targeted per-person). */
  roles: readonly RoleCode[]
  /** True only for stock events visible on a phone for the store (never patient names!). */
  storePhoneVisible: boolean
  tone: NotificationTone
  /** Whether multiple events of this kind within 10 minutes should collapse into one grouped line. */
  groupWithin10m: boolean
  /** Include the actor's own actions (true ONLY for own refused ops). */
  includeOwn: boolean
  /** Translation key prefix under notifications:kinds.<kind> */
  titleKey: string
  groupTitleKey?: string
  actionLabelKey?: string
}

/**
 * Single registry for all notifications described in docs/rules-office.md Part 1.
 * Adding a new event means adding one entry here (and its EN/FR words in notifications.json).
 */
export const NOTIFICATION_KINDS: Record<
  NotificationKind,
  NotificationKindSpec
> = {
  stock_sent: {
    kind: 'stock_sent',
    roles: ['pharmacist'],
    storePhoneVisible: true,
    tone: 'main',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.stock_sent',
    actionLabelKey: 'actions.checkThem',
  },
  stock_request_closed: {
    kind: 'stock_request_closed',
    roles: ['pharmacist'],
    storePhoneVisible: true,
    tone: 'warn',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.stock_request_closed',
    actionLabelKey: 'actions.open',
  },
  stock_request_opened: {
    kind: 'stock_request_opened',
    roles: ['storekeeper'],
    storePhoneVisible: true,
    tone: 'info',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.stock_request_opened',
    actionLabelKey: 'actions.sendOut',
  },
  transfer_confirm_diff: {
    kind: 'transfer_confirm_diff',
    roles: ['storekeeper', 'accountant'],
    storePhoneVisible: true,
    tone: 'warn',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.transfer_confirm_diff',
    actionLabelKey: 'actions.open',
  },
  pharmacy_new_list: {
    kind: 'pharmacy_new_list',
    roles: ['cashier'],
    storePhoneVisible: false,
    tone: 'main',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.pharmacy_new_list',
    actionLabelKey: 'actions.open',
  },
  pharmacy_drugs_to_give: {
    kind: 'pharmacy_drugs_to_give',
    roles: ['pharmacist'],
    storePhoneVisible: false,
    tone: 'ok',
    groupWithin10m: true,
    includeOwn: false,
    titleKey: 'kinds.pharmacy_drugs_to_give',
    groupTitleKey: 'groups.pharmacy_drugs_to_give',
    actionLabelKey: 'actions.open',
  },
  emergency_visit: {
    kind: 'emergency_visit',
    roles: ['pharmacist'],
    storePhoneVisible: false,
    tone: 'bad',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.emergency_visit',
    actionLabelKey: 'actions.open',
  },
  patient_admitted: {
    kind: 'patient_admitted',
    roles: ['pharmacist'],
    storePhoneVisible: false,
    tone: 'info',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.patient_admitted',
    actionLabelKey: 'actions.open',
  },
  payment_for_drugs: {
    kind: 'payment_for_drugs',
    roles: ['pharmacist'],
    storePhoneVisible: false,
    tone: 'ok',
    groupWithin10m: true,
    includeOwn: false,
    titleKey: 'kinds.payment_for_drugs',
    groupTitleKey: 'groups.payment_for_drugs',
    actionLabelKey: 'actions.open',
  },
  payment_request_result: {
    kind: 'payment_request_result',
    roles: ['cashier'],
    storePhoneVisible: false,
    tone: 'info',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.payment_request_result',
    actionLabelKey: 'actions.open',
  },
  cash_shift_closed: {
    kind: 'cash_shift_closed',
    roles: ['accountant', 'treasurer', 'admin'],
    storePhoneVisible: false,
    tone: 'main',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.cash_shift_closed',
    actionLabelKey: 'actions.receiveCash',
  },
  cash_received_for_cashier: {
    kind: 'cash_received_for_cashier',
    roles: ['cashier'],
    storePhoneVisible: false,
    tone: 'ok',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.cash_received_for_cashier',
    actionLabelKey: 'actions.open',
  },
  cash_received_by_admin: {
    kind: 'cash_received_by_admin',
    roles: ['accountant', 'treasurer'],
    storePhoneVisible: false,
    tone: 'warn',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.cash_received_by_admin',
    actionLabelKey: 'actions.open',
  },
  pharmacy_shift_closed: {
    kind: 'pharmacy_shift_closed',
    roles: ['accountant', 'admin'],
    storePhoneVisible: false,
    tone: 'info',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.pharmacy_shift_closed',
    actionLabelKey: 'actions.open',
  },
  day_report_ready: {
    kind: 'day_report_ready',
    roles: ['accountant', 'treasurer', 'admin'],
    storePhoneVisible: false,
    tone: 'info',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.day_report_ready',
    actionLabelKey: 'actions.open',
  },
  issue_to_check: {
    kind: 'issue_to_check',
    roles: ['admin'],
    storePhoneVisible: false,
    tone: 'warn',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.issue_to_check',
    actionLabelKey: 'actions.open',
  },
  price_missing: {
    kind: 'price_missing',
    roles: ['admin', 'accountant', 'treasurer'],
    storePhoneVisible: false,
    tone: 'warn',
    groupWithin10m: true,
    includeOwn: false,
    titleKey: 'kinds.price_missing',
    groupTitleKey: 'groups.price_missing',
    actionLabelKey: 'actions.open',
  },
  price_first: {
    kind: 'price_first',
    roles: ['admin', 'accountant', 'treasurer'],
    storePhoneVisible: false,
    tone: 'info',
    groupWithin10m: true,
    includeOwn: false,
    titleKey: 'kinds.price_first',
    groupTitleKey: 'groups.price_first',
    actionLabelKey: 'actions.open',
  },
  price_list_waiting: {
    kind: 'price_list_waiting',
    roles: ['admin', 'accountant', 'treasurer'],
    storePhoneVisible: false,
    tone: 'main',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.price_list_waiting',
    actionLabelKey: 'actions.open',
  },
  price_list_decided: {
    kind: 'price_list_decided',
    roles: ['admin', 'accountant', 'treasurer', 'cashier', 'pharmacist'],
    storePhoneVisible: false,
    tone: 'ok',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.price_list_decided',
    actionLabelKey: 'actions.open',
  },
  staff_request_waiting: {
    kind: 'staff_request_waiting',
    roles: ['admin'],
    storePhoneVisible: false,
    tone: 'main',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.staff_request_waiting',
    actionLabelKey: 'actions.open',
  },
  staff_approved_away: {
    kind: 'staff_approved_away',
    roles: ['admin'],
    storePhoneVisible: false,
    tone: 'warn',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.staff_approved_away',
    actionLabelKey: 'actions.open',
  },
  staff_request_answered: {
    kind: 'staff_request_answered',
    roles: ['accountant', 'treasurer'],
    storePhoneVisible: false,
    tone: 'ok',
    groupWithin10m: false,
    includeOwn: false,
    titleKey: 'kinds.staff_request_answered',
    actionLabelKey: 'actions.makePassword',
  },
  own_op_refused: {
    kind: 'own_op_refused',
    roles: [],
    storePhoneVisible: true,
    tone: 'bad',
    groupWithin10m: false,
    includeOwn: true,
    titleKey: 'kinds.own_op_refused',
    actionLabelKey: 'actions.open',
  },
}

export interface RawNotificationEvent {
  id: string
  kind: NotificationKind
  at: string
  actorId: string | null
  targetStaffId?: string | null
  title: string
  detail: string
  route: string
  done: boolean
  count?: number
  groupIds?: string[]
  /** Override tone (e.g. bad for refused payment request). */
  tone?: NotificationTone
  /** Override action label key if needed. */
  actionLabelKey?: string
}

const TEN_MINUTES_MS = 10 * 60 * 1000

/**
 * Group repeated same-kind events occurring within 10 minutes into one summary line,
 * sort newest first, and cap at maxItems (50 per docs/rules-office.md).
 */
export function groupAndLimitNotifications(
  events: readonly RawNotificationEvent[],
  formatGroupTitle: (kind: NotificationKind, count: number) => string,
  maxItems = 50,
): RawNotificationEvent[] {
  const sorted = [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const out: RawNotificationEvent[] = []

  for (const ev of sorted) {
    const spec = NOTIFICATION_KINDS[ev.kind]
    if (!spec.groupWithin10m || !spec.groupTitleKey) {
      out.push(ev)
      continue
    }
    const evMs = Date.parse(ev.at)
    const match = out.find(
      (existing) =>
        existing.kind === ev.kind &&
        existing.done === ev.done &&
        Math.abs(Date.parse(existing.at) - evMs) <= TEN_MINUTES_MS,
    )
    if (match) {
      const nextCount = (match.count ?? 1) + 1
      match.count = nextCount
      match.groupIds = [...(match.groupIds ?? [match.id]), ev.id]
      match.title = formatGroupTitle(ev.kind, nextCount)
    } else {
      out.push({ ...ev, count: 1, groupIds: [ev.id] })
    }
  }

  return out.slice(0, maxItems)
}

/** Note on a price list that only tells the others about a first price. */
export const FIRST_PRICE_NOTE = 'First price'

export function isNotificationVisibleToPerson(
  ev: RawNotificationEvent,
  params: {
    staffId: string
    roles: readonly string[]
    isStorePhone: boolean
    allowedKindsForPerson?: ReadonlySet<NotificationKind>
  },
): boolean {
  const spec = NOTIFICATION_KINDS[ev.kind]
  if (params.isStorePhone && !spec.storePhoneVisible) {
    return false
  }
  if (!spec.includeOwn && ev.actorId && ev.actorId === params.staffId) {
    return false
  }
  if (ev.targetStaffId && ev.targetStaffId !== params.staffId) {
    return false
  }
  if (params.allowedKindsForPerson) {
    return params.allowedKindsForPerson.has(ev.kind)
  }
  if (spec.roles.length === 0) return true
  return spec.roles.some((r) => params.roles.includes(r))
}
