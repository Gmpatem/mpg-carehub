import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import {
  getHospitalDb,
  notifyHospitalDbChanged,
  subscribeHospitalDbChanges,
} from '@/db/database'
import type { ComputerConfig, DeviceRecord } from '@/db/types'

export interface DevicesSnapshot {
  observedAt: number
  devices: readonly DeviceRecord[]
  currentComputer: ComputerConfig | null
}

export function useHospitalDevices(code: string): DevicesSnapshot | undefined {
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
    if (!valid)
      return { devices: [], currentComputer: null, observedAt: Date.now() }
    const db = getHospitalDb(normalized)
    const [devices, compEntry] = await Promise.all([
      db.devices.toArray(),
      db.device_settings.get('computer'),
    ])
    devices.sort((a, b) => a.device_number - b.device_number)
    return {
      observedAt: Date.now(),
      devices,
      currentComputer: (compEntry?.value as ComputerConfig | undefined) ?? null,
    }
  }, [normalized, valid, remoteTick])
}

export async function setThisComputerSoundEnabled(
  code: string,
  enabled: boolean,
): Promise<void> {
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return
  const db = getHospitalDb(normalized)
  const entry = await db.device_settings.get('computer')
  const cur = entry?.value as ComputerConfig | undefined
  if (!cur) return
  await db.device_settings.put({
    key: 'computer',
    value: {
      ...cur,
      sound_enabled: enabled,
    },
  })
  notifyHospitalDbChanged(normalized)
}

export async function syncLocalDeviceRecord(
  code: string,
  device: DeviceRecord,
): Promise<void> {
  const normalized = normalizeHospitalCode(code)
  const db = getHospitalDb(normalized)
  await db.transaction('rw', [db.devices, db.device_settings], async () => {
    await db.devices.put(device)
    const entry = await db.device_settings.get('computer')
    const cur = entry?.value as ComputerConfig | undefined
    if (cur && cur.device_id === device.id) {
      await db.device_settings.put({
        key: 'computer',
        value: {
          ...cur,
          label: device.label,
          department: device.department,
        },
      })
    }
  })
  notifyHospitalDbChanged(normalized)
}
