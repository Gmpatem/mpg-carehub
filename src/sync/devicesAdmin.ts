import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { syncLocalDeviceRecord } from '@/db/devices'
import type { ComputerConfig, DeviceRecord } from '@/db/types'
import { ensureFreshStaffSession, getStaffSupabaseClient } from '@/sync/client'
import { getHospitalSyncEngine } from '@/sync/receiver'

export type DevicesServerFetcher = (params: {
  hospitalCode: string
  clinicId: string
  actorStaffId: string
}) => Promise<readonly DeviceRecord[] | null>

export const defaultDevicesServerFetcher: DevicesServerFetcher = async ({
  hospitalCode,
  clinicId,
  actorStaffId,
}) => {
  const code = normalizeHospitalCode(hospitalCode)
  const ensured = await ensureFreshStaffSession(code, actorStaffId).catch(
    () => null,
  )
  if (!ensured || !ensured.ok) return null

  const client = getStaffSupabaseClient(code, actorStaffId)
  const { data, error } = await client
    .from('devices')
    .select(
      'id, clinic_id, device_number, label, department, last_seen, created_by, created_at, seq',
    )
    .eq('clinic_id', clinicId)
    .order('device_number', { ascending: true })

  if (error || !Array.isArray(data)) return null
  return data as DeviceRecord[]
}

export async function refreshDevicesFromServer(
  hospitalCode: string,
  clinicId: string,
  actorStaffId: string,
  fetcher: DevicesServerFetcher = defaultDevicesServerFetcher,
): Promise<boolean> {
  const code = normalizeHospitalCode(hospitalCode)
  const rows = await fetcher({
    hospitalCode: code,
    clinicId,
    actorStaffId,
  }).catch(() => null)
  if (!rows) return false

  const db = getHospitalDb(code)
  await db.transaction('rw', [db.devices, db.device_settings], async () => {
    if (rows.length > 0) {
      await db.devices.bulkPut([...rows])
    }
    const compEntry = await db.device_settings.get('computer')
    const curComp = compEntry?.value as ComputerConfig | undefined
    if (curComp) {
      const match = rows.find((r) => r.id === curComp.device_id)
      if (
        match &&
        (match.label !== curComp.label ||
          match.department !== curComp.department)
      ) {
        await db.device_settings.put({
          key: 'computer',
          value: {
            ...curComp,
            label: match.label,
            department: match.department,
          },
        })
      }
    }
  })
  notifyHospitalDbChanged(code)
  return true
}

export type UpdateDeviceResult =
  | { ok: true; device: DeviceRecord }
  | {
      ok: false
      kind: 'name_in_use' | 'forbidden' | 'offline_or_network' | 'error'
    }

export type UpdateDeviceCaller = (params: {
  hospitalCode: string
  actorStaffId: string
  deviceId: string
  label: string
  department: ComputerConfig['department']
}) => Promise<UpdateDeviceResult>

export const defaultUpdateDeviceCaller: UpdateDeviceCaller = async ({
  hospitalCode,
  actorStaffId,
  deviceId,
  label,
  department,
}) => {
  const code = normalizeHospitalCode(hospitalCode)
  const ensured = await ensureFreshStaffSession(code, actorStaffId).catch(
    () => null,
  )
  if (!ensured || !ensured.ok) {
    return { ok: false, kind: 'offline_or_network' }
  }
  const client = getStaffSupabaseClient(code, actorStaffId)
  try {
    const { data, error } = await client.rpc('update_device', {
      p_hospital_code: code,
      p_device_id: deviceId,
      p_label: label,
      p_department: department,
    })
    if (error) {
      const msg = (error.message ?? '').toLowerCase()
      if (msg.includes('device_name_in_use') || msg.includes('23505')) {
        return { ok: false, kind: 'name_in_use' }
      }
      if (msg.includes('forbidden')) {
        return { ok: false, kind: 'forbidden' }
      }
      return { ok: false, kind: 'error' }
    }
    return { ok: true, device: data as DeviceRecord }
  } catch {
    return { ok: false, kind: 'offline_or_network' }
  }
}

export async function runUpdateDevice(
  hospitalCode: string,
  actorStaffId: string,
  deviceId: string,
  label: string,
  department: ComputerConfig['department'],
  caller: UpdateDeviceCaller = defaultUpdateDeviceCaller,
): Promise<UpdateDeviceResult> {
  const code = normalizeHospitalCode(hospitalCode)
  const res = await caller({
    hospitalCode: code,
    actorStaffId,
    deviceId,
    label,
    department,
  })
  if (res.ok) {
    await syncLocalDeviceRecord(code, res.device)
    getHospitalSyncEngine(code).requestSaveSync()
  }
  return res
}
