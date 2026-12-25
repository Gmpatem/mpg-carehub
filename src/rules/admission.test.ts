import { describe, expect, it } from 'vitest'
import cases from '@/rules/fixtures/roomChargeCases.json'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'

describe('computeRoomCharges (shared fixture)', () => {
  for (const c of cases) {
    it(c.name, () => {
      const res = computeRoomCharges({
        admittedAt: c.admittedAt,
        leavingAt: c.leavingAt,
        rule: c.rule as RoomChargeRule,
        timeZone: c.timeZone,
        bedStays: c.bedStays,
      })
      expect(res.totalUnits).toBe(c.expected.totalUnits)
      expect(res.totalAmount).toBe(c.expected.totalAmount)
      expect(
        res.lines.map((l) => ({
          bed_stay_id: l.bed_stay_id,
          quantity: l.quantity,
          unit_name: l.unit_name,
          unit_price: l.unit_price,
          amount: l.amount,
        })),
      ).toEqual(c.expected.lines)
    })
  }
})
