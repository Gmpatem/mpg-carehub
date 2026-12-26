import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router'
import { getHospitalDb } from '@/db/database'

interface StaffOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

/** Who works at this computer now, for the pages and pop-ups of the cashier. */
export function useActiveStaff(hospitalCode: string) {
  const ctx = useOutletContext<StaffOutletContext | undefined>()
  const [fallback, setFallback] = useState({ id: '', name: '' })
  useEffect(() => {
    if (ctx?.activeStaffId || !hospitalCode) return
    let cancelled = false
    void getHospitalDb(hospitalCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallback({ id: staff.staff_id, name: staff.full_name })
        }
      })
    return () => {
      cancelled = true
    }
  }, [ctx?.activeStaffId, hospitalCode])

  return {
    staffId: ctx?.activeStaffId || fallback.id,
    staffName: ctx?.activeStaffName || fallback.name,
    /** Empty where nobody is logged in, as in the tests of single pages. */
    roles: ctx?.activeStaffRoles ?? [],
    deviceId: ctx?.activeDeviceId,
  }
}
