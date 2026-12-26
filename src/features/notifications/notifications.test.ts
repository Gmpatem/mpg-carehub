import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_KINDS,
  groupAndLimitNotifications,
  isNotificationVisibleToPerson,
  type RawNotificationEvent,
} from '@/rules/notifications'

function makeEvent(
  overrides: Partial<RawNotificationEvent>,
): RawNotificationEvent {
  return {
    id: overrides.id ?? 'e1',
    kind: overrides.kind ?? 'stock_sent',
    at: overrides.at ?? '2026-12-26T09:00:00.000Z',
    actorId: overrides.actorId ?? 'staff-a',
    title: overrides.title ?? 'Sent stock',
    detail: overrides.detail ?? 'Ruth Ndive',
    route: overrides.route ?? 'pharmacy',
    done: overrides.done ?? false,
    ...overrides,
  }
}

describe('notifications rules (new-layout #8)', () => {
  it('defines every event from rules-office.md in the single registry', () => {
    expect(Object.keys(NOTIFICATION_KINDS).length).toBeGreaterThanOrEqual(22)
    expect(NOTIFICATION_KINDS.own_op_refused.includeOwn).toBe(true)
    expect(NOTIFICATION_KINDS.stock_sent.storePhoneVisible).toBe(true)
    expect(NOTIFICATION_KINDS.pharmacy_drugs_to_give.storePhoneVisible).toBe(
      false,
    )
    expect(NOTIFICATION_KINDS.payment_for_drugs.storePhoneVisible).toBe(false)
  })

  it('hides own actions except refused ops', () => {
    const ownTransfer = makeEvent({
      kind: 'stock_sent',
      actorId: 'staff-a',
    })
    expect(
      isNotificationVisibleToPerson(ownTransfer, {
        staffId: 'staff-a',
        roles: ['pharmacist'],
        isStorePhone: false,
      }),
    ).toBe(false)

    const ownRefused = makeEvent({
      kind: 'own_op_refused',
      actorId: 'staff-a',
      targetStaffId: 'staff-a',
    })
    expect(
      isNotificationVisibleToPerson(ownRefused, {
        staffId: 'staff-a',
        roles: ['cashier'],
        isStorePhone: false,
      }),
    ).toBe(true)
  })

  it('restricts store phone to stock events only (never patient events)', () => {
    const transfer = makeEvent({ kind: 'stock_sent', actorId: 'other' })
    const drugs = makeEvent({
      kind: 'pharmacy_drugs_to_give',
      actorId: 'other',
    })
    const admitted = makeEvent({ kind: 'patient_admitted', actorId: 'other' })

    expect(
      isNotificationVisibleToPerson(transfer, {
        staffId: 'store1',
        roles: ['storekeeper', 'pharmacist'],
        isStorePhone: true,
      }),
    ).toBe(true)
    expect(
      isNotificationVisibleToPerson(drugs, {
        staffId: 'store1',
        roles: ['pharmacist'],
        isStorePhone: true,
      }),
    ).toBe(false)
    expect(
      isNotificationVisibleToPerson(admitted, {
        staffId: 'store1',
        roles: ['pharmacist'],
        isStorePhone: true,
      }),
    ).toBe(false)
  })

  it('groups repeated same-kind events within 10 minutes into one line and caps at 50', () => {
    const base = Date.parse('2026-12-26T09:00:00.000Z')
    const events: RawNotificationEvent[] = [0, 2, 4, 6].map((min, i) =>
      makeEvent({
        id: `pay-${i}`,
        kind: 'payment_for_drugs',
        at: new Date(base + min * 60_000).toISOString(),
        actorId: 'cashier1',
      }),
    )
    const grouped = groupAndLimitNotifications(
      events,
      (_kind, count) => `Paid: ${count} patients with drugs to give`,
      50,
    )
    expect(grouped).toHaveLength(1)
    expect(grouped[0].count).toBe(4)
    expect(grouped[0].groupIds).toHaveLength(4)
    expect(grouped[0].title).toBe('Paid: 4 patients with drugs to give')
  })
})
