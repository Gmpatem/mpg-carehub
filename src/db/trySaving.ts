import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type { ComputerConfig } from '@/db/types'

export type TryPatientSyncStatus = 'saved' | 'waiting' | 'not_saved'

export interface TrySavingRow {
  id: string
  patientNumber: string
  fullName: string
  savedByName: string
  syncStatus: TryPatientSyncStatus
  createdAt: string
}

export interface TrySavingViewData {
  clinicId: string
  deviceId: string
  maker: {
    staffId: string
    username: string
    fullName: string
  } | null
  rows: TrySavingRow[]
}

export function useTrySavingData(
  hospitalCode: string,
  activeStaffId: string,
): TrySavingViewData | undefined {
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
      return { clinicId: '', deviceId: '', maker: null, rows: [] }
    }
    const db = getHospitalDb(normalized)
    const [clinic, computerEntry, recentPatients, activeStaff, activeAuth] =
      await Promise.all([
        db.clinics.toCollection().first(),
        db.device_settings.get('computer'),
        db.patients.orderBy('created_at').reverse().limit(20).toArray(),
        activeStaffId
          ? db.staff.get(activeStaffId)
          : Promise.resolve(undefined),
        activeStaffId
          ? db.local_staff_auth.get(activeStaffId)
          : Promise.resolve(undefined),
      ])

    const computer = computerEntry?.value as ComputerConfig | undefined
    const clinicId = clinic?.id ?? computer?.clinic_id ?? ''
    const deviceId = computer?.device_id ?? ''

    const maker = activeStaff
      ? {
          staffId: activeStaff.id,
          username: activeStaff.username,
          fullName: activeStaff.full_name,
        }
      : activeAuth
        ? {
            staffId: activeAuth.staff_id,
            username: activeAuth.username,
            fullName: activeAuth.full_name,
          }
        : null

    if (recentPatients.length === 0) {
      return { clinicId, deviceId, maker, rows: [] }
    }

    const markKeys = recentPatients.map((p) => `patients:${p.id}`)
    const creatorIds = Array.from(
      new Set(recentPatients.map((p) => p.created_by).filter(Boolean)),
    )

    const [marks, creators, authCreators] = await Promise.all([
      db.pending_marks.bulkGet(markKeys),
      creatorIds.length > 0
        ? db.staff.bulkGet(creatorIds)
        : Promise.resolve([]),
      creatorIds.length > 0
        ? db.local_staff_auth.bulkGet(creatorIds)
        : Promise.resolve([]),
    ])

    const creatorNames = new Map<string, string>()
    for (const st of creators) {
      if (st) creatorNames.set(st.id, st.full_name)
    }
    for (const au of authCreators) {
      if (au && !creatorNames.has(au.staff_id)) {
        creatorNames.set(au.staff_id, au.full_name)
      }
    }

    const rows: TrySavingRow[] = recentPatients.map((p, index) => {
      const mark = marks[index]
      const syncStatus: TryPatientSyncStatus =
        mark?.status === 'rejected'
          ? 'not_saved'
          : mark?.status === 'waiting'
            ? 'waiting'
            : 'saved'
      return {
        id: p.id,
        patientNumber: p.patient_number,
        fullName: p.full_name,
        savedByName: creatorNames.get(p.created_by) ?? '—',
        syncStatus,
        createdAt: p.created_at,
      }
    })

    return { clinicId, deviceId, maker, rows }
  }, [normalized, valid, activeStaffId, tick])
}
