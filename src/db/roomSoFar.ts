import type { CareHubDatabase } from '@/db/database'
import type { BedStayRecord, VisitRecord } from '@/db/types'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'

/**
 * Room charges so far of the patients who are still in a bed. They are not on
 * the saved bill before discharge, so every place that shows a balance adds
 * them here. Visits without a running bed are left out of the answer.
 */
export async function loadRoomSoFar(
  db: CareHubDatabase,
  visits: readonly VisitRecord[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  const inBed = visits.filter((v) => v.admitted_at && !v.discharged_at)
  if (inBed.length === 0) return result
  const [stays, clinic] = await Promise.all([
    db.bed_stays
      .where('visit_id')
      .anyOf(inBed.map((v) => v.id))
      .toArray(),
    db.clinics.get(inBed[0]!.clinic_id),
  ])
  const staysByVisit = new Map<string, BedStayRecord[]>()
  for (const stay of stays) {
    const list = staysByVisit.get(stay.visit_id) ?? []
    list.push(stay)
    staysByVisit.set(stay.visit_id, list)
  }
  const nowIso = new Date().toISOString()
  for (const visit of inBed) {
    const charges = computeRoomCharges({
      admittedAt: visit.admitted_at!,
      leavingAt: nowIso,
      rule: (visit.room_charge_rule ??
        clinic?.room_charge_rule ??
        'per_night') as RoomChargeRule,
      timeZone: clinic?.time_zone,
      bedStays: (staysByVisit.get(visit.id) ?? []).map((s) => ({
        ...s,
        room_name: '',
      })),
    })
    result.set(visit.id, charges.totalAmount)
  }
  return result
}

/** The saved totals of one visit with its room charges so far added. */
export function withRoomSoFar<T extends { total: number; paid: number }>(
  totals: T,
  roomSoFar: number | undefined,
): T {
  if (!roomSoFar) return totals
  return {
    ...totals,
    ...computeBillTotalsWithRoom({
      savedTotal: totals.total,
      paid: totals.paid,
      roomSoFarTotal: roomSoFar,
    }),
  }
}
