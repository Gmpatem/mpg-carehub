import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type { StaffRecord } from '@/db/types'

export function useHospitalStaffList(
  code: string,
): readonly StaffRecord[] | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) return []
    const rows = await getHospitalDb(normalized).staff.toArray()
    return rows.sort((a, b) => a.full_name.localeCompare(b.full_name))
  }, [normalized, valid, remoteTick])
}
