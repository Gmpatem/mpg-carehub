import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type {
  ComputerConfig,
  DeviceRecord,
  LocalStaffAuthRecord,
  SyncStateMeta,
} from '@/db/types'

export interface AuthOverview {
  knownPeople: LocalStaffAuthRecord[]
  computer: ComputerConfig | null
  existingDevices: DeviceRecord[]
  initialDownloadDone: boolean
  adminName: string
}

export async function getKnownStaffAuthList(
  hospitalCode: string,
): Promise<LocalStaffAuthRecord[]> {
  const normalized = normalizeHospitalCode(hospitalCode)
  if (!isValidHospitalCode(normalized)) return []
  const db = getHospitalDb(normalized)
  const list = await db.local_staff_auth
    .orderBy('last_unlocked_at')
    .reverse()
    .toArray()
  return list
}

export async function countUnsentOpsForStaff(
  hospitalCode: string,
  staffId: string,
): Promise<number> {
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  const ops = await db.local_ops
    .where('status')
    .anyOf(['pending', 'rejected'])
    .toArray()
  return ops.filter((o) => o.maker_staff_id === staffId).length
}

export function useAuthOverview(
  hospitalCode: string,
): AuthOverview | undefined {
  const normalized = normalizeHospitalCode(hospitalCode)
  const valid = isValidHospitalCode(normalized)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) {
      return {
        knownPeople: [],
        computer: null,
        existingDevices: [],
        initialDownloadDone: false,
        adminName: '',
      }
    }
    const db = getHospitalDb(normalized)
    const [knownPeople, computerEntry, syncEntry, existingDevices, staffRows] =
      await Promise.all([
        db.local_staff_auth.orderBy('last_unlocked_at').reverse().toArray(),
        db.device_settings.get('computer'),
        db.device_settings.get('sync'),
        db.devices.toArray(),
        db.staff.toArray(),
      ])
    const activeAdmin = staffRows.find(
      (s) => s.active && s.roles.includes('admin'),
    )
    const syncMeta = syncEntry?.value as SyncStateMeta | undefined
    return {
      knownPeople,
      computer: (computerEntry?.value as ComputerConfig | undefined) ?? null,
      existingDevices,
      initialDownloadDone: Boolean(syncMeta?.initial_download_done),
      adminName: activeAdmin?.full_name ?? '',
    }
  }, [normalized, valid, tick])
}
