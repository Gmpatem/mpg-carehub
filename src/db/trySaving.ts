import { useEffect, useMemo, useState } from 'react'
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

export async function readTrySavingMeta(
  hospitalCode: string,
  activeStaffId: string,
): Promise<{
  clinicId: string
  deviceId: string
  maker: TrySavingViewData['maker']
}> {
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  const [clinic, computerEntry, activeStaff, activeAuth] = await Promise.all([
    db.clinics.toCollection().first(),
    db.device_settings.get('computer'),
    activeStaffId ? db.staff.get(activeStaffId) : Promise.resolve(undefined),
    activeStaffId
      ? db.local_staff_auth.get(activeStaffId)
      : Promise.resolve(undefined),
  ])
  const computer = computerEntry?.value as ComputerConfig | undefined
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
  return {
    clinicId: clinic?.id ?? computer?.clinic_id ?? '',
    deviceId: computer?.device_id ?? '',
    maker,
  }
}

export function useTrySavingData(
  hospitalCode: string,
  activeStaffId: string,
): TrySavingViewData | undefined {
  const normalized = normalizeHospitalCode(hospitalCode)
  const valid = isValidHospitalCode(normalized)
  const [tick, setTick] = useState(0)
  const [computer, setComputer] = useState<ComputerConfig | null>(null)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  useEffect(() => {
    if (!valid) return
    let cancelled = false
    void getHospitalDb(normalized)
      .device_settings.get('computer')
      .then((entry) => {
        if (!cancelled) {
          setComputer((entry?.value as ComputerConfig | undefined) ?? null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [normalized, valid, tick])

  const meta = useLiveQuery(async () => {
    if (!valid) {
      return {
        clinicId: '',
        maker: null,
        staffNameEntries: [] as Array<[string, string]>,
      }
    }
    const db = getHospitalDb(normalized)
    const [clinic, staffList, authList] = await Promise.all([
      db.clinics.toCollection().first(),
      db.staff.toArray(),
      db.local_staff_auth.toArray(),
    ])
    const clinicId = clinic?.id ?? ''

    const nameMap = new Map<string, string>()
    let maker: TrySavingViewData['maker'] = null
    for (const st of staffList) {
      nameMap.set(st.id, st.full_name)
      if (st.id === activeStaffId) {
        maker = {
          staffId: st.id,
          username: st.username,
          fullName: st.full_name,
        }
      }
    }
    for (const au of authList) {
      if (!nameMap.has(au.staff_id)) {
        nameMap.set(au.staff_id, au.full_name)
      }
      if (!maker && au.staff_id === activeStaffId) {
        maker = {
          staffId: au.staff_id,
          username: au.username,
          fullName: au.full_name,
        }
      }
    }
    return {
      clinicId,
      maker,
      staffNameEntries: Array.from(nameMap.entries()),
    }
  }, [normalized, valid, activeStaffId, tick])

  const rawRows = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    return db.transaction('r', [db.patients, db.pending_marks], async () => {
      const [recentPatients, allMarks] = await Promise.all([
        db.patients.orderBy('created_at').reverse().limit(20).toArray(),
        db.pending_marks.toArray(),
      ])
      if (recentPatients.length === 0) return []

      const markMap = new Map(allMarks.map((m) => [m.key, m]))
      return recentPatients.map((p) => {
        const mark = markMap.get(`patients:${p.id}`)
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
          createdBy: p.created_by,
          syncStatus,
          createdAt: p.created_at,
        }
      })
    })
  }, [normalized, valid, tick])

  const staffNames = useMemo(
    () => (meta ? new Map(meta.staffNameEntries) : null),
    [meta],
  )

  const rows = useMemo(() => {
    if (!rawRows || !staffNames) return undefined
    return rawRows.map((r) => ({
      id: r.id,
      patientNumber: r.patientNumber,
      fullName: r.fullName,
      savedByName: staffNames.get(r.createdBy) ?? '—',
      syncStatus: r.syncStatus,
      createdAt: r.createdAt,
    }))
  }, [rawRows, staffNames])

  return useMemo(() => {
    if (!meta || rows === undefined) return undefined
    return {
      clinicId: meta.clinicId || computer?.clinic_id || '',
      deviceId: computer?.device_id ?? '',
      maker: meta.maker,
      rows,
    }
  }, [meta, computer?.clinic_id, computer?.device_id, rows])
}
