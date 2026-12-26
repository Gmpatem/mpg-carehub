import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { applyBrandColour, type BrandColour } from '@/config/brand'
import {
  isValidHospitalCode,
  moduleListToSettings,
  normalizeHospitalCode,
  type ModuleSettings,
} from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type { ClinicRecord, VisitTotalsRecord } from '@/db/types'
import { hospitalDayRangeUtcIso } from '@/lib/format'
import { isWalkInVisibleInLists } from '@/rules/cashier'

export interface HospitalResolvedSettings {
  id: string
  code: string
  name: string
  shortName: string
  colour: BrandColour
  logo: string | null
  isSample: boolean
  currency: string
  timeZone: string
  paymentMethods: string[]
  modules: ModuleSettings
  unpaidDispensing: 'warn' | 'block'
  roomChargeRule: 'per_night' | 'per_day'
  expiryWarningDays: number
  paperWidth: string
  defaultLanguage: 'en' | 'fr'
  dataVersion: number
  lastSeq: number
}

export function resolveHospitalSettings(
  clinic: ClinicRecord,
): HospitalResolvedSettings {
  return {
    id: clinic.id,
    code: clinic.code,
    name: clinic.name,
    shortName: clinic.short_name,
    colour: applyBrandColour(clinic.main_colour),
    logo: clinic.logo,
    isSample: clinic.is_sample,
    currency: clinic.currency,
    timeZone: clinic.time_zone,
    paymentMethods: [...clinic.payment_methods],
    modules: moduleListToSettings(clinic.modules),
    unpaidDispensing: clinic.unpaid_dispensing === 'block' ? 'block' : 'warn',
    roomChargeRule:
      clinic.room_charge_rule === 'per_day' ? 'per_day' : 'per_night',
    expiryWarningDays: clinic.expiry_warning_days,
    paperWidth: clinic.paper_width,
    defaultLanguage: clinic.default_language === 'fr' ? 'fr' : 'en',
    dataVersion: clinic.data_version,
    lastSeq: clinic.last_seq,
  }
}

export async function getHospitalRecord(
  code: string,
): Promise<ClinicRecord | null> {
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return null
  const db = getHospitalDb(normalized)
  const record = await db.clinics.where('code').equals(normalized).first()
  return record ?? null
}

export function useHospitalRecord(
  code: string,
): ClinicRecord | null | undefined {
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
    if (!valid) return null
    return await getHospitalRecord(normalized)
  }, [normalized, valid, remoteTick])
}

export function useActiveReceiverRoles(
  code: string,
  clinicId: string,
): { hasAccountant: boolean; hasTreasurer: boolean } | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(clinicId)
  return useLiveQuery(async () => {
    if (!valid) return undefined
    const db = getHospitalDb(normalized)
    const staff = await db.staff.where('clinic_id').equals(clinicId).toArray()
    let hasAccountant = false
    let hasTreasurer = false
    for (const s of staff) {
      if (!s.active) continue
      if (s.roles.includes('accountant')) hasAccountant = true
      if (s.roles.includes('treasurer')) hasTreasurer = true
    }
    return { hasAccountant, hasTreasurer }
  }, [normalized, valid, clinicId])
}

export function useWaitingCashBadgeCount(
  code: string,
  clinic: ClinicRecord | null | undefined,
  enabled: boolean,
): number {
  const normalized = normalizeHospitalCode(code)
  const clinicId = clinic?.id ?? ''
  const valid =
    enabled &&
    isValidHospitalCode(normalized) &&
    Boolean(clinicId) &&
    Boolean(clinic) &&
    clinic?.cash_handover_enabled !== false
  const count = useLiveQuery(async () => {
    if (!valid || !clinic) return 0
    const db = getHospitalDb(normalized)
    const [closings, handovers] = await Promise.all([
      db.cash_closings.where('clinic_id').equals(clinicId).toArray(),
      db.cash_handovers.where('clinic_id').equals(clinicId).toArray(),
    ])
    const withHandover = new Set(handovers.map((h) => h.closing_id))
    let waiting = 0
    for (const c of closings) {
      if (withHandover.has(c.id)) continue
      if ((c.expected_by_method?.cash ?? 0) === 0 && c.counted_cash === 0) {
        continue
      }
      if (
        clinic.cash_handover_from &&
        c.closed_at < clinic.cash_handover_from
      ) {
        continue
      }
      waiting += 1
    }
    return waiting
  }, [
    normalized,
    valid,
    clinicId,
    clinic?.cash_handover_enabled,
    clinic?.cash_handover_from,
  ])
  return count ?? 0
}

export function useOpenIssuesBadgeCount(
  code: string,
  clinicId: string,
  enabled: boolean,
): number {
  const normalized = normalizeHospitalCode(code)
  const valid = enabled && isValidHospitalCode(normalized) && Boolean(clinicId)
  const count = useLiveQuery(async () => {
    if (!valid) return 0
    const db = getHospitalDb(normalized)
    return await db.issues
      .where('clinic_id')
      .equals(clinicId)
      .filter((i) => !i.resolved_at)
      .count()
  }, [normalized, valid, clinicId])
  return count ?? 0
}

/** How many of the newest bills are read before the badge reads them all. */
const BADGE_FIRST_LOOK = 200

export function useWaitingBillsBadgeCount(
  code: string,
  clinicId: string,
  timeZone: string | null | undefined,
  enabled: boolean,
): number {
  const normalized = normalizeHospitalCode(code)
  const valid = enabled && isValidHospitalCode(normalized) && Boolean(clinicId)
  const count = useLiveQuery(async () => {
    if (!valid) return 0
    const db = getHospitalDb(normalized)
    const now = new Date()
    const { startIso, endIso } = hospitalDayRangeUtcIso(now, timeZone)
    const { startIso: yesterdayStartIso } = hospitalDayRangeUtcIso(
      new Date(now.getTime() - 86_400_000),
      timeZone,
    )
    const countWaiting = async (candidates: VisitTotalsRecord[]) => {
      if (candidates.length === 0) return 0
      const visits = await db.visits.bulkGet(candidates.map((t) => t.visit_id))
      let waiting = 0
      for (let i = 0; i < candidates.length; i += 1) {
        const t = candidates[i]!
        const v = visits[i]
        if (!v || !isWalkInVisibleInLists(v, t.paid, now, timeZone)) continue
        const isToday = t.last_activity_at >= startIso
        if (!isToday && !(v.is_walk_in && t.paid <= 0)) continue
        waiting += 1
      }
      return waiting
    }
    const unpaidNewestFirst = () =>
      db.visit_totals
        .where('[clinic_id+last_activity_at]')
        .between([clinicId, yesterdayStartIso], [clinicId, endIso], true, true)
        .reverse()
        .filter((t) => t.missing_prices > 0 || t.balance > 0)
    // The menu shows "99+" from 100 on, so a busy day needs no exact count.
    const newest = await unpaidNewestFirst().limit(BADGE_FIRST_LOOK).toArray()
    const waiting = await countWaiting(newest)
    if (waiting > 99 || newest.length < BADGE_FIRST_LOOK) return waiting
    return await countWaiting(await unpaidNewestFirst().toArray())
  }, [normalized, valid, clinicId, timeZone])
  return count ?? 0
}
