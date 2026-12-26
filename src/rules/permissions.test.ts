import { describe, expect, it } from 'vitest'
import {
  ALL_ACTIONS,
  OP_TYPES,
  ROLE_PERMISSIONS,
  ROLES,
  canReceiveCashWithFallback,
  getAllowedActionsForRoles,
  isPharmacyModuleOp,
  roleAllowsAction,
} from '@/rules/permissions'

describe('permissions rules', () => {
  it('defines permissions for every standard role using valid actions', () => {
    const actionSet = new Set<string>(ALL_ACTIONS)
    for (const role of ROLES) {
      const allowed = ROLE_PERMISSIONS[role]
      expect(allowed.length).toBeGreaterThan(0)
      for (const action of allowed) {
        expect(actionSet.has(action)).toBe(true)
      }
    }
  })

  it('enforces exact role separation across all roles and ops', () => {
    expect(roleAllowsAction(['cashier'], 'patient.create')).toBe(true)
    expect(roleAllowsAction(['cashier'], 'service.save')).toBe(false)
    expect(roleAllowsAction(['cashier'], 'dispense.record')).toBe(false)

    expect(roleAllowsAction(['pharmacist'], 'dispense.record')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'visit.open')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'patient.create')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'bill.add_items')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'bill.cancel_item')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'stock.request')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'stock.close_request')).toBe(true)
    expect(roleAllowsAction(['pharmacist'], 'patient.update')).toBe(false)

    expect(roleAllowsAction(['storekeeper'], 'stock.receive')).toBe(true)
    expect(roleAllowsAction(['storekeeper'], 'stock.fix_delivery')).toBe(true)
    expect(roleAllowsAction(['storekeeper'], 'stock.close_request')).toBe(true)
    expect(roleAllowsAction(['storekeeper'], 'product.add')).toBe(true)
    expect(roleAllowsAction(['storekeeper'], 'barcode.link')).toBe(true)
    expect(roleAllowsAction(['storekeeper'], 'service.save')).toBe(false)
    expect(roleAllowsAction(['storekeeper'], 'product.save')).toBe(false)

    expect(roleAllowsAction(['accountant'], 'ops.read')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'reports.view')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'cash.receive')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'cash.close')).toBe(false)
    expect(roleAllowsAction(['accountant'], 'service.save')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'product.save')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'clinic.save')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'device.manage')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'price_list.enter')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'staff_request.ask')).toBe(true)
    expect(roleAllowsAction(['accountant'], 'staff_request.approve')).toBe(
      false,
    )

    expect(roleAllowsAction(['treasurer'], 'ops.read')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'reports.view')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'cash.receive')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'cash.close')).toBe(false)
    expect(roleAllowsAction(['treasurer'], 'service.save')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'product.save')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'clinic.save')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'device.manage')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'price_list.enter')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'staff_request.ask')).toBe(true)
    expect(roleAllowsAction(['treasurer'], 'staff_request.approve')).toBe(false)

    expect(roleAllowsAction(['viewer'], 'ops.read')).toBe(true)
    expect(roleAllowsAction(['viewer'], 'reports.view')).toBe(true)
    expect(roleAllowsAction(['viewer'], 'cash.receive')).toBe(false)
    for (const op of OP_TYPES) {
      expect(roleAllowsAction(['viewer'], op)).toBe(false)
    }

    expect(roleAllowsAction(['admin'], 'service.save')).toBe(true)
    expect(roleAllowsAction(['admin'], 'product.save')).toBe(true)
    expect(roleAllowsAction(['admin'], 'clinic.save')).toBe(true)
    expect(roleAllowsAction(['admin'], 'cash.receive')).toBe(true)
    expect(roleAllowsAction(['admin'], 'op.set_aside')).toBe(true)
    expect(roleAllowsAction(['admin'], 'device.manage')).toBe(true)
    expect(roleAllowsAction(['admin'], 'patient.create')).toBe(false)
    expect(roleAllowsAction(['admin'], 'payment.record')).toBe(false)
    expect(roleAllowsAction(['cashier'], 'op.set_aside')).toBe(false)
    expect(roleAllowsAction(['cashier'], 'device.manage')).toBe(false)
    expect(roleAllowsAction(['pharmacist'], 'op.set_aside')).toBe(false)
    expect(roleAllowsAction(['pharmacist'], 'device.manage')).toBe(false)
    expect(roleAllowsAction(['storekeeper'], 'op.set_aside')).toBe(false)
    expect(roleAllowsAction(['storekeeper'], 'device.manage')).toBe(false)
    expect(roleAllowsAction(['viewer'], 'device.manage')).toBe(false)

    expect(
      getAllowedActionsForRoles(['cashier', 'pharmacist']).has(
        'dispense.record',
      ),
    ).toBe(true)
    expect(
      roleAllowsAction(['nurse'], 'patient.create', {
        nurse: ['patient.create'],
      }),
    ).toBe(true)
  })

  it('identifies pharmacy and inventory ops gated by module settings', () => {
    expect(isPharmacyModuleOp('product.save')).toBe(true)
    expect(isPharmacyModuleOp('product.add')).toBe(true)
    expect(isPharmacyModuleOp('barcode.link')).toBe(true)
    expect(isPharmacyModuleOp('stock.receive')).toBe(true)
    expect(isPharmacyModuleOp('stock.fix_delivery')).toBe(true)
    expect(isPharmacyModuleOp('stock.request')).toBe(true)
    expect(isPharmacyModuleOp('stock.close_request')).toBe(true)
    expect(isPharmacyModuleOp('dispense.record')).toBe(true)
    expect(isPharmacyModuleOp('patient.create')).toBe(false)
    expect(isPharmacyModuleOp('service.save')).toBe(false)
    expect(isPharmacyModuleOp('clinic.save')).toBe(false)
  })

  it('falls back to the other of accountant/treasurer when chosen role has no active staff', () => {
    const accountant = { id: 'acc-1', active: true, roles: ['accountant'] }
    const treasurer = { id: 'tr-1', active: true, roles: ['treasurer'] }
    const cashier = { id: 'cash-1', active: true, roles: ['cashier'] }

    // Normal: accountant chosen, accountant active
    expect(
      canReceiveCashWithFallback(
        ['accountant'],
        'accountant',
        [accountant, treasurer, cashier],
        'cash-1',
      ),
    ).toBe(true)
    expect(
      canReceiveCashWithFallback(
        ['treasurer'],
        'accountant',
        [accountant, treasurer, cashier],
        'cash-1',
      ),
    ).toBe(false)

    // Fallback: accountant chosen, no active accountant -> treasurer may receive
    expect(
      canReceiveCashWithFallback(
        ['treasurer'],
        'accountant',
        [treasurer, cashier],
        'cash-1',
      ),
    ).toBe(true)

    // Fallback: treasurer chosen, no active treasurer -> accountant may receive
    expect(
      canReceiveCashWithFallback(
        ['accountant'],
        'treasurer',
        [accountant, cashier],
        'cash-1',
      ),
    ).toBe(true)

    // Fallback when the only accountant IS the closing's cashier
    const accCashier = {
      id: 'ac-1',
      active: true,
      roles: ['accountant', 'cashier'],
    }
    expect(
      canReceiveCashWithFallback(
        ['treasurer'],
        'accountant',
        [accCashier, treasurer],
        'ac-1',
      ),
    ).toBe(true)

    // Admin always allowed
    expect(
      canReceiveCashWithFallback(
        ['admin'],
        'accountant',
        [accountant, treasurer, cashier],
        'cash-1',
      ),
    ).toBe(true)
  })
})
