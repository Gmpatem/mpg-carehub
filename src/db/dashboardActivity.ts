import { useLiveQuery } from 'dexie-react-hooks'
import { getHospitalDb } from '@/db/database'
import { hospitalDayRangeUtcIso } from '@/lib/format'

/** A small Home preview. Only records carrying a device id can name a computer. */
export function useDashboardActivity(
  hospitalCode: string,
  clinicId: string,
  dayKey: string,
  timeZone: string,
  includeStock = false,
) {
  return useLiveQuery(async () => {
    const db = getHospitalDb(hospitalCode)
    const { startIso, endIso } = hospitalDayRangeUtcIso(
      new Date(`${dayKey}T12:00:00Z`),
      timeZone,
    )
    const [payments, shifts, stock] = await Promise.all([
      db.payments
        .where('[clinic_id+taken_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .reverse()
        .limit(50)
        .toArray(),
      db.pharmacy_shifts
        .where('[clinic_id+closed_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .reverse()
        .limit(20)
        .toArray(),
      includeStock
        ? db.stock_documents
            .where('[clinic_id+created_at]')
            .between([clinicId, startIso], [clinicId, endIso], true, true)
            .reverse()
            .limit(20)
            .toArray()
        : [],
    ])
    const events = [
      ...stock
        .filter((document) => Boolean(document.device_id))
        .map((document) => ({
          id: document.id,
          deviceId: document.device_id!,
          staffId: document.created_by,
          at: document.created_at,
          kind: 'stock',
        })),
      ...payments
        .filter((p) => p.clinic_id === clinicId)
        .map((p) => ({
          id: p.id,
          deviceId: p.device_id,
          staffId: p.created_by,
          at: p.taken_at,
          kind: p.kind,
        })),
      ...shifts
        .filter((s) => s.clinic_id === clinicId)
        .map((s) => ({
          id: s.id,
          deviceId: s.device_id,
          staffId: s.pharmacist_id,
          at: s.closed_at,
          kind: 'pharmacy_shift',
        })),
    ].sort((a, b) => b.at.localeCompare(a.at))
    const seen = new Set<string>()
    const latest = events
      .filter((e) => {
        if (seen.has(e.deviceId)) return false
        seen.add(e.deviceId)
        return true
      })
      .slice(0, 3)
    const [devices, staff] = await Promise.all([
      db.devices.bulkGet(latest.map((e) => e.deviceId)),
      db.staff.bulkGet(latest.map((e) => e.staffId)),
    ])
    return latest.flatMap((e, i) => {
      const device = devices[i]
      if (!device || device.clinic_id !== clinicId) return []
      return [
        {
          ...e,
          department: device.department,
          computer: device.label,
          staff: staff[i]?.full_name ?? '',
          lastSeen: device.last_seen,
        },
      ]
    })
  }, [hospitalCode, clinicId, dayKey, timeZone, includeStock])
}
