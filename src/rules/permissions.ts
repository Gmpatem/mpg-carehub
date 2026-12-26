export const ROLES = [
  'cashier',
  'pharmacist',
  'storekeeper',
  'accountant',
  'treasurer',
  'viewer',
  'admin',
] as const

export type RoleCode = (typeof ROLES)[number]
export type CashHandoverReceiver = 'accountant' | 'treasurer' | 'both'

export const OP_TYPES = [
  'patient.create',
  'patient.update',
  'visit.open',
  'visit.move',
  'visit.admit',
  'visit.change_bed',
  'visit.discharge',
  'visit.undo_discharge',
  'bill.add_items',
  'bill.cancel_item',
  'bill.take_off_return',
  'bill.set_price',
  'op.set_aside',
  'payment.record',
  'payment.refund',
  'payment.correct',
  'cash.close',
  'cash.receive',
  'pharmacy.close_shift',
  'dispense.record',
  'dispense.return',
  'stock.receive',
  'stock.fix_delivery',
  'stock.transfer',
  'stock.confirm_transfer',
  'stock.request',
  'stock.close_request',
  'stock.give',
  'stock.remove',
  'stock.count',
  'stock.check',
  'stock.opening',
  'barcode.link',
  'service.save',
  'product.save',
  'product.add',
  'clinic.save',
  'issue.resolve',
  'price_list.enter',
  'price_list.confirm',
  'price_list.refuse',
  'price_list.take_back',
  'price_list.let_count',
  'staff_request.ask',
  'staff_request.approve',
  'staff_request.refuse',
  'staff_request.keep',
  'staff_request.undo',
] as const

export type OpType = (typeof OP_TYPES)[number]

export const STAGE_2_PART_1_OPS = [
  'patient.create',
  'patient.update',
  'service.save',
  'product.save',
  'barcode.link',
  'clinic.save',
] as const satisfies readonly OpType[]

export const NON_OP_ACTIONS = [
  'ops.read',
  'reports.view',
  'staff.manage',
  'brand.manage',
  'device.register',
  'device.manage',
  'numbers.reserve',
] as const

export type NonOpAction = (typeof NON_OP_ACTIONS)[number]
export type ActionCode = OpType | NonOpAction

export const ALL_ACTIONS: readonly ActionCode[] = [
  ...OP_TYPES,
  ...NON_OP_ACTIONS,
]

const RECEIVER_PERMISSIONS: readonly ActionCode[] = [
  'ops.read',
  'reports.view',
  'cash.receive',
  'stock.count',
  'stock.check',
  'device.register',
  'device.manage',
  'numbers.reserve',
  'service.save',
  'product.save',
  'clinic.save',
  'bill.set_price',
  'price_list.enter',
  'price_list.confirm',
  'price_list.refuse',
  'price_list.take_back',
  'price_list.let_count',
  'staff_request.ask',
]

export const ROLE_PERMISSIONS: Readonly<
  Record<RoleCode, readonly ActionCode[]>
> = {
  cashier: [
    'patient.create',
    'patient.update',
    'visit.open',
    'visit.move',
    'visit.admit',
    'visit.change_bed',
    'visit.discharge',
    'visit.undo_discharge',
    'bill.add_items',
    'bill.cancel_item',
    'bill.take_off_return',
    'payment.record',
    'payment.refund',
    'payment.correct',
    'cash.close',
    'device.register',
    'numbers.reserve',
  ],
  pharmacist: [
    'patient.create',
    'visit.open',
    'bill.add_items',
    'bill.cancel_item',
    'dispense.record',
    'dispense.return',
    'stock.request',
    'stock.close_request',
    'stock.confirm_transfer',
    'pharmacy.close_shift',
    'barcode.link',
    'device.register',
    'numbers.reserve',
  ],
  storekeeper: [
    'stock.receive',
    'stock.fix_delivery',
    'stock.transfer',
    'stock.close_request',
    'stock.give',
    'stock.remove',
    'stock.count',
    'stock.opening',
    'product.add',
    'barcode.link',
    'device.register',
    'numbers.reserve',
  ],
  accountant: RECEIVER_PERMISSIONS,
  treasurer: RECEIVER_PERMISSIONS,
  viewer: ['ops.read', 'reports.view', 'device.register', 'numbers.reserve'],
  admin: [
    'bill.set_price',
    'op.set_aside',
    'cash.receive',
    'stock.count',
    'stock.check',
    'stock.opening',
    'barcode.link',
    'service.save',
    'product.save',
    'clinic.save',
    'issue.resolve',
    'price_list.enter',
    'price_list.confirm',
    'price_list.refuse',
    'price_list.take_back',
    'price_list.let_count',
    'staff_request.ask',
    'staff_request.approve',
    'staff_request.refuse',
    'staff_request.keep',
    'staff_request.undo',
    'ops.read',
    'reports.view',
    'staff.manage',
    'brand.manage',
    'device.register',
    'device.manage',
    'numbers.reserve',
  ],
}

export function roleAllowsAction(
  roles: readonly string[],
  action: ActionCode,
  extraPermissions?: Readonly<Record<string, readonly string[]>>,
): boolean {
  for (const role of roles) {
    const builtIn = (ROLE_PERMISSIONS as Record<string, readonly string[]>)[
      role
    ]
    if (builtIn?.includes(action)) return true
    const extra = extraPermissions?.[role]
    if (extra?.includes(action)) return true
  }
  return false
}

export function getAllowedActionsForRoles(
  roles: readonly string[],
  extraPermissions?: Readonly<Record<string, readonly string[]>>,
): Set<string> {
  const result = new Set<string>()
  for (const role of roles) {
    const builtIn = (ROLE_PERMISSIONS as Record<string, readonly string[]>)[
      role
    ]
    if (builtIn) {
      for (const action of builtIn) result.add(action)
    }
    const extra = extraPermissions?.[role]
    if (extra) {
      for (const action of extra) result.add(action)
    }
  }
  return result
}

export function canReceiveCashForClinic(
  roles: readonly string[],
  receiver: CashHandoverReceiver = 'both',
): boolean {
  if (roles.includes('admin')) return true
  if (receiver === 'accountant' || receiver === 'both') {
    if (roles.includes('accountant')) return true
  }
  if (receiver === 'treasurer' || receiver === 'both') {
    if (roles.includes('treasurer')) return true
  }
  return false
}

export interface ActiveStaffSummary {
  id: string
  active: boolean
  roles: readonly string[]
}

/**
 * Matches public.op_cash_receive fallback rule (docs/rules-office.md Part 2):
 * if nobody active (excluding the closing's cashier) holds the chosen role,
 * the other of 'accountant' and 'treasurer' may receive the cash.
 * Admin/Director can always receive.
 */
export function canReceiveCashWithFallback(
  roles: readonly string[],
  receiver: CashHandoverReceiver = 'accountant',
  activeStaff: readonly ActiveStaffSummary[],
  closingCashierId?: string | null,
): boolean {
  if (canReceiveCashForClinic(roles, receiver)) return true
  const hasActive = (role: 'accountant' | 'treasurer') =>
    activeStaff.some(
      (s) => s.active && s.id !== closingCashierId && s.roles.includes(role),
    )
  if (receiver === 'accountant' && !hasActive('accountant')) {
    return roles.includes('treasurer')
  }
  if (receiver === 'treasurer' && !hasActive('treasurer')) {
    return roles.includes('accountant')
  }
  return false
}

export function isPharmacyModuleOp(opType: string): boolean {
  return (
    opType === 'dispense.record' ||
    opType === 'dispense.return' ||
    opType === 'bill.take_off_return' ||
    opType === 'stock.receive' ||
    opType === 'stock.fix_delivery' ||
    opType === 'stock.transfer' ||
    opType === 'stock.request' ||
    opType === 'stock.close_request' ||
    opType === 'stock.give' ||
    opType === 'stock.remove' ||
    opType === 'stock.count' ||
    opType === 'stock.opening' ||
    opType === 'product.save' ||
    opType === 'product.add' ||
    opType === 'barcode.link'
  )
}
