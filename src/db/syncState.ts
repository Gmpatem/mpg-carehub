import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type { LocalOpRecord, LocalStaffAuthRecord } from '@/db/types'

export interface ConnectionDialogData {
  rejected: LocalOpRecord[]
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
      return { rejected: [], expiredStaff: [], adminName: '' }
    }
    const db = getHospitalDb(normalized)
    const [rejected, allStaffAuth, allStaff] = await Promise.all([
      db.local_ops.where('status').equals('rejected').sortBy('created_at'),
      db.local_staff_auth.toArray(),
      db.staff.toArray(),
    ])
    const expiredStaff = allStaffAuth.filter((s) => s.session_expired)
    const activeAdmin = allStaff.find(
      (s) => s.active && s.roles.includes('admin'),
    )
    return {
      rejected,
      expiredStaff,
      adminName: activeAdmin?.full_name ?? '',
    }
  }, [normalized, valid, enabled, tick])
}
