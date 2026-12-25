import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type { LocalOpRecord, LocalStaffAuthRecord } from '@/db/types'

export interface ConnectionDialogData {
  rejected: LocalOpRecord[]
  deactivatedOps: LocalOpRecord[]
  expiredStaff: LocalStaffAuthRecord[]
  adminName: string
}

export function useConnectionDialogData(
  hospitalCode: string,
  enabled: boolean,
): ConnectionDialogData | undefined {
  const normalized = normalizeHospitalCode(hospitalCode)
  const valid = isValidHospitalCode(normalized)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!valid || !enabled) return
    return subscribeHospitalDbChanges(normalized, () => {
      setTick((prev) => prev + 1)
    })
  }, [normalized, valid, enabled])

  return useLiveQuery(async () => {
    if (!valid || !enabled) {
      return {
        rejected: [],
        deactivatedOps: [],
        expiredStaff: [],
        adminName: '',
      }
    }
    const db = getHospitalDb(normalized)
    const [activeOps, allStaffAuth, allStaff] = await Promise.all([
      db.local_ops.where('status').anyOf(['pending', 'rejected']).toArray(),
      db.local_staff_auth.toArray(),
      db.staff.toArray(),
    ])
    const sorted = activeOps.sort(
      (a, b) =>
        (a.local_seq ?? 0) - (b.local_seq ?? 0) ||
        a.created_at.localeCompare(b.created_at),
    )
    const staffById = new Map(allStaff.map((s) => [s.id, s]))
    const authById = new Set(allStaffAuth.map((s) => s.staff_id))

    const rejected = sorted.filter((op) => op.status === 'rejected')
    const deactivatedOps = sorted.filter(
      (op) =>
        op.status === 'pending' &&
        (staffById.get(op.maker_staff_id)?.active === false ||
          !authById.has(op.maker_staff_id)),
    )
    const expiredStaff = allStaffAuth.filter((s) => s.session_expired)
    const activeAdmin = allStaff.find(
      (s) => s.active && s.roles.includes('admin'),
    )
    return {
      rejected,
      deactivatedOps,
      expiredStaff,
      adminName: activeAdmin?.full_name ?? '',
    }
  }, [normalized, valid, enabled, tick])
}
