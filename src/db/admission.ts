import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type {
  BedStayRecord,
  PatientRecord,
  ServiceRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'
import { hospitalDayRangeUtcIso, todayIsoDateInTimeZone } from '@/lib/format'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeResult,
  type RoomChargeRule,
} from '@/rules/admission'

/**
 * Triggers a re-render automatically when the hospital's calendar day rolls over at midnight.
 */
export function useHospitalDayTick(timeZone?: string | null): string {
  const [dayKey, setDayKey] = useState(() =>
    todayIsoDateInTimeZone(new Date(), timeZone),
  )
  useEffect(() => {
    let timerId = 0
    const scheduleNext = () => {
      const { endIso } = hospitalDayRangeUtcIso(new Date(), timeZone)
      const msUntilNext = Math.max(
        5_000,
        Date.parse(endIso) - Date.now() + 2_000,
      )
      timerId = window.setTimeout(
        () => {
          const next = todayIsoDateInTimeZone(new Date(), timeZone)
          setDayKey((prev) => (prev === next ? prev : next))
          scheduleNext()
        },
        Math.min(msUntilNext, 3_600_000),
      )
    }
    const next = todayIsoDateInTimeZone(new Date(), timeZone)
    setDayKey((prev) => (prev === next ? prev : next))
    scheduleNext()
    return () => window.clearTimeout(timerId)
  }, [timeZone])
  return dayKey
}

export function useRoomServices(
  code: string,
  clinicId: string,
): ServiceRecord[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const services = await db.services
      .where('clinic_id')
      .equals(clinicId)
      .toArray()
    return services
      .filter((s) => s.active && s.category === 'room')
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [normalized, valid, clinicId])
  return data ?? []
}

export function useOccupiedBedsInRoom(
  code: string,
  roomServiceId: string,
  excludeVisitId?: string,
): { bedLabel: string; patientName: string }[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(roomServiceId)
  const data = useLiveQuery(async () => {
    if (!valid) return []
    const db = getHospitalDb(normalized)
    const stays = await db.bed_stays.toArray()
    const active = stays.filter(
      (b) =>
        b.room_service_id === roomServiceId &&
        b.ended_at === null &&
        b.visit_id !== excludeVisitId,
    )
    if (active.length === 0) return []
    const visits = await db.visits.bulkGet(active.map((b) => b.visit_id))
    const patIds = Array.from(
      new Set(
        visits.map((v) => v?.patient_id).filter((x): x is string => Boolean(x)),
      ),
    )
    const patients = patIds.length > 0 ? await db.patients.bulkGet(patIds) : []
    const patById = new Map(
      patients
        .filter((p): p is PatientRecord => Boolean(p))
        .map((p) => [p.id, p]),
    )
    const visitById = new Map(
      visits.filter((v): v is VisitRecord => Boolean(v)).map((v) => [v.id, v]),
    )
    return active.map((b) => {
      const v = visitById.get(b.visit_id)
      const pt = v?.patient_id ? patById.get(v.patient_id) : undefined
      return {
        bedLabel: b.bed_label,
        patientName: pt?.full_name ?? '',
      }
    })
  }, [normalized, valid, roomServiceId, excludeVisitId])
  return data ?? []
}

export interface AdmittedListRow {
  id: string
  visit: VisitRecord
  patient: PatientRecord | null
  activeBed: BedStayRecord | null
  roomName: string
  roomServiceId: string
  bedLabel: string
  totals: VisitTotalsRecord | null
  roomSoFar: RoomChargeResult | null
  liveTotal: number
  paid: number
  liveBalance: number
  drugsToGive: number
  isDischargedToday: boolean
}

export function useAdmittedList(
  code: string,
  clinicId: string,
  rule: RoomChargeRule,
  timeZone?: string | null,
): { rows: AdmittedListRow[]; dischargedTodayCount: number; loading: boolean } {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  const dayTick = useHospitalDayTick(timeZone)

  const data = useLiveQuery(async () => {
    if (!valid) return { rows: [], dischargedTodayCount: 0 }
    const db = getHospitalDb(normalized)
    const { startIso, endIso } = hospitalDayRangeUtcIso(new Date(), timeZone)
    const [visits, stays, services] = await Promise.all([
      db.visits.where('clinic_id').equals(clinicId).toArray(),
      db.bed_stays.where('clinic_id').equals(clinicId).toArray(),
      db.services.where('clinic_id').equals(clinicId).toArray(),
    ])
    const svcById = new Map(services.map((s) => [s.id, s]))

    const relevantVisits = visits.filter(
      (v) =>
        v.admitted_at !== null &&
        (v.discharged_at === null ||
          (v.discharged_at >= startIso && v.discharged_at <= endIso)),
    )
    if (relevantVisits.length === 0) {
      return { rows: [], dischargedTodayCount: 0 }
    }
    const visitIds = relevantVisits.map((v) => v.id)
    const patIds = Array.from(
      new Set(
        relevantVisits
          .map((v) => v.patient_id)
          .filter((x): x is string => Boolean(x)),
      ),
    )
    const [totalsList, patientsList] = await Promise.all([
      db.visit_totals.bulkGet(visitIds),
      patIds.length > 0 ? db.patients.bulkGet(patIds) : [],
    ])
    const totByVisit = new Map(
      totalsList
        .filter((t): t is VisitTotalsRecord => Boolean(t))
        .map((t) => [t.visit_id, t]),
    )
    const patById = new Map<string, PatientRecord>()
    for (const p of patientsList) {
      if (p) patById.set(p.id, p)
    }

    const staysByVisit = new Map<string, BedStayRecord[]>()
    for (const s of stays) {
      const list = staysByVisit.get(s.visit_id) ?? []
      list.push(s)
      staysByVisit.set(s.visit_id, list)
    }

    const nowIso = new Date().toISOString()
    let dischargedTodayCount = 0
    const rows: AdmittedListRow[] = relevantVisits.map((v) => {
      const vStays = (staysByVisit.get(v.id) ?? []).sort((a, b) =>
        a.started_at.localeCompare(b.started_at),
      )
      const isDischarged = v.discharged_at !== null
      if (isDischarged) dischargedTodayCount += 1
      const activeBed =
        [...vStays]
          .filter(
            (b) =>
              b.ended_at === null ||
              Date.parse(b.ended_at) > Date.parse(b.started_at),
          )
          .pop() ?? null
      const roomName = activeBed
        ? (svcById.get(activeBed.room_service_id)?.name ?? '')
        : ''
      const tot = totByVisit.get(v.id) ?? null
      const roomSoFar =
        !isDischarged && v.admitted_at
          ? computeRoomCharges({
              admittedAt: v.admitted_at,
              leavingAt: nowIso,
              rule: (v.room_charge_rule ?? rule) as RoomChargeRule,
              timeZone,
              bedStays: vStays.map((s) => ({
                ...s,
                room_name: svcById.get(s.room_service_id)?.name ?? '',
              })),
            })
          : null
      const combined = computeBillTotalsWithRoom({
        savedTotal: tot?.total ?? 0,
        paid: tot?.paid ?? 0,
        roomSoFarTotal: roomSoFar?.totalAmount ?? 0,
      })
      return {
        id: v.id,
        visit: v,
        patient: v.patient_id ? (patById.get(v.patient_id) ?? null) : null,
        activeBed,
        roomName,
        roomServiceId: activeBed?.room_service_id ?? '',
        bedLabel: activeBed?.bed_label ?? '',
        totals: tot,
        roomSoFar,
        liveTotal: combined.total,
        paid: combined.paid,
        liveBalance: combined.balance,
        drugsToGive: tot?.drugs_to_give ?? 0,
        isDischargedToday: isDischarged,
      }
    })

    rows.sort((a, b) =>
      (b.visit.admitted_at ?? '').localeCompare(a.visit.admitted_at ?? ''),
    )
    return { rows, dischargedTodayCount }
  }, [normalized, valid, clinicId, rule, timeZone, dayTick])

  return {
    rows: data?.rows ?? [],
    dischargedTodayCount: data?.dischargedTodayCount ?? 0,
    loading: data === undefined,
  }
}

export function useVisitBedStays(code: string, visitId: string) {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(visitId)
  return useLiveQuery(async () => {
    if (!valid)
      return {
        stays: [] as BedStayRecord[],
        roomNames: new Map<string, string>(),
      }
    const db = getHospitalDb(normalized)
    const [stays, services] = await Promise.all([
      db.bed_stays.where('visit_id').equals(visitId).toArray(),
      db.services.toArray(),
    ])
    stays.sort((a, b) => a.started_at.localeCompare(b.started_at))
    const roomNames = new Map(services.map((s) => [s.id, s.name]))
    return { stays, roomNames }
  }, [normalized, valid, visitId])
}
