import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import {
  getHospitalDb,
  subscribeDeviceMetaChanges,
  subscribeHospitalDbChanges,
} from '@/db/database'
import type {
  ComputerConfig,
  DeviceRecord,
  LocalStaffAuthRecord,
  SyncStateMeta,
} from '@/db/types'

export interface AuthOverview {
  knownPeople: LocalStaffAuthRecord[]
  inactiveStaffIds: string[]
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
  return db.local_staff_auth.orderBy('last_unlocked_at').reverse().toArray()
}

/** A single cached identity for isolated settings routes without shell context. */
export function useLocalStaffRoles(
  hospitalCode: string,
  staffId?: string,
  enabled = true,
) {
  return useLiveQuery(async () => {
    if (!enabled || !hospitalCode) return [] as string[]
    const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
    const person = staffId
      ? await db.local_staff_auth.get(staffId)
      : await db.local_staff_auth.orderBy('last_unlocked_at').reverse().first()
    return person?.roles ?? []
  }, [hospitalCode, staffId, enabled])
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
    const bump = () => setTick((prev) => prev + 1)
    const unsubRemote = subscribeHospitalDbChanges(normalized, bump)
    const unsubLocalMeta = subscribeDeviceMetaChanges(normalized, bump)
    return () => {
      unsubRemote()
      unsubLocalMeta()
    }
  }, [normalized, valid])

  const reactiveCore = useLiveQuery(async () => {
    if (!valid) {
      return {
        knownPeople: [] as LocalStaffAuthRecord[],
        inactiveStaffIds: [] as string[],
        existingDevices: [] as DeviceRecord[],
        adminName: '',
      }
    }
    const db = getHospitalDb(normalized)
    const [knownPeople, existingDevices, staffRows] = await Promise.all([
      db.local_staff_auth.orderBy('last_unlocked_at').reverse().toArray(),
      db.devices.toArray(),
      db.staff.toArray(),
    ])
    const activeAdmin = staffRows.find(
      (s) => s.active && s.roles.includes('admin'),
    )
    const inactiveStaffIds = staffRows.filter((s) => !s.active).map((s) => s.id)
    return {
      knownPeople,
      inactiveStaffIds,
      existingDevices,
      adminName: activeAdmin?.full_name ?? '',
    }
  }, [normalized, valid, tick])

  // Read computer/sync metadata outside useLiveQuery so high-frequency device_settings
  // mutations (e.g. popping reserved_numbers) never trigger re-renders or flicker to undefined.
  const [deviceMeta, setDeviceMeta] = useState<{
    hospitalCode: string
    computer: ComputerConfig | null
    initialDownloadDone: boolean
  } | null>(null)

  const devicesStamp =
    reactiveCore?.existingDevices
      .map((d) => `${d.id}:${d.label}:${d.department}`)
      .join('|') ?? ''
  const metaKey = `${normalized}:${tick}:${devicesStamp}`

  useEffect(() => {
    if (!valid) return
    let cancelled = false
    const db = getHospitalDb(normalized)
    void Promise.all([
      db.device_settings.get('computer'),
      db.device_settings.get('sync'),
    ]).then(([computerEntry, syncEntry]) => {
      if (cancelled || typeof window === 'undefined') return
      const syncMeta = syncEntry?.value as SyncStateMeta | undefined
      setDeviceMeta({
        hospitalCode: normalized,
        computer: (computerEntry?.value as ComputerConfig | undefined) ?? null,
        initialDownloadDone: Boolean(syncMeta?.initial_download_done),
      })
    })
    return () => {
      cancelled = true
    }
  }, [normalized, valid, metaKey])

  if (!valid) {
    return {
      knownPeople: [],
      inactiveStaffIds: [],
      computer: null,
      existingDevices: [],
      initialDownloadDone: false,
      adminName: '',
    }
  }
  if (!reactiveCore || !deviceMeta || deviceMeta.hospitalCode !== normalized) {
    return undefined
  }

  return {
    knownPeople: reactiveCore.knownPeople,
    inactiveStaffIds: reactiveCore.inactiveStaffIds,
    computer: deviceMeta.computer,
    existingDevices: reactiveCore.existingDevices,
    initialDownloadDone: deviceMeta.initialDownloadDone,
    adminName: reactiveCore.adminName,
  }
}
