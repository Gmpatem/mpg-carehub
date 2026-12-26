import { useLiveQuery } from 'dexie-react-hooks'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'

export function usePriceListsPanelData(
  hospitalCode: string,
  clinicId: string,
  activeStaffId: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  return useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const db = getHospitalDb(code)
    const [lists, staff, localAuth, services, products, units] =
      await Promise.all([
        db.price_lists.where('clinic_id').equals(clinicId).toArray(),
        db.staff.where('clinic_id').equals(clinicId).toArray(),
        db.local_staff_auth.toArray(),
        db.services.where('clinic_id').equals(clinicId).toArray(),
        db.products.where('clinic_id').equals(clinicId).toArray(),
        db.product_units.where('clinic_id').equals(clinicId).toArray(),
      ])
    const activeOfficeCount = staff.filter(
      (s) =>
        s.active &&
        !s.must_change_password &&
        (s.roles.includes('admin') ||
          s.roles.includes('accountant') ||
          s.roles.includes('treasurer')),
    ).length
    return {
      lists: lists.sort((a, b) => b.entered_at.localeCompare(a.entered_at)),
      staffById: new Map(staff.map((s) => [s.id, s.full_name])),
      localAuth: localAuth.filter(
        (la) =>
          la.staff_id !== activeStaffId &&
          la.pin_hash &&
          (la.roles.includes('admin') ||
            la.roles.includes('accountant') ||
            la.roles.includes('treasurer')),
      ),
      services: services.filter((s) => s.active),
      products: products.filter((p) => p.active),
      units: units.filter((u) => u.active),
      isSoloOffice: activeOfficeCount <= 1,
    }
  }, [code, clinicId, activeStaffId])
}

export function useStaffRequestsPanelData(
  hospitalCode: string,
  clinicId: string,
  activeStaffId: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  return useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const db = getHospitalDb(code)
    const [requests, staff] = await Promise.all([
      db.staff_requests.where('clinic_id').equals(clinicId).toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])
    return {
      waiting: requests.filter((r) => r.status === 'waiting'),
      away: requests.filter((r) => r.status === 'approved_away'),
      approvedForMe: requests.filter(
        (r) => r.status === 'approved' && r.asked_by === activeStaffId,
      ),
      staffById: new Map(staff.map((s) => [s.id, s.full_name])),
    }
  }, [code, clinicId, activeStaffId])
}

export function usePendingOfficeDecisions(
  hospitalCode: string,
  clinicId: string,
  activeStaffId: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  return useLiveQuery(async () => {
    if (!code || !clinicId) return null
    const db = getHospitalDb(code)
    const [priceLists, staffRequests, staff] = await Promise.all([
      db.price_lists
        .where('clinic_id')
        .equals(clinicId)
        .filter((p) => p.status === 'waiting')
        .toArray(),
      db.staff_requests
        .where('clinic_id')
        .equals(clinicId)
        .filter((r) => r.status === 'waiting' || r.status === 'approved_away')
        .toArray(),
      db.staff.where('clinic_id').equals(clinicId).toArray(),
    ])
    return {
      priceLists: priceLists.filter((p) => p.entered_by !== activeStaffId),
      staffRequests,
      staffById: new Map(staff.map((s) => [s.id, s.full_name])),
    }
  }, [code, clinicId, activeStaffId])
}
