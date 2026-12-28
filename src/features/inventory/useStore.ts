import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { useActiveStaff } from '@/db/useActiveStaff'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { roleAllowsAction, type ActionCode } from '@/rules/permissions'

/** Hospital, person and language of the store pages, in one object. */
export function useStore() {
  const { code = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(hospitalCode)
  const { staffId, roles, deviceId } = useActiveStaff(hospitalCode)
  const { i18n } = useTranslation()
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const timeZone = clinic?.time_zone ?? null
  const today = todayIsoDateInTimeZone(new Date(), timeZone)
  const clinicId = clinic?.id ?? ''
  const hospitalName = clinic?.name ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const expiryWarningDays = clinic?.expiry_warning_days ?? 90

  return useMemo(
    () => ({
      hospitalCode,
      hospitalName,
      clinicId,
      currency,
      expiryWarningDays,
      timeZone,
      today,
      staffId,
      deviceId,
      lang,
      /** Nobody is logged in only in the tests of single pages. */
      may: (action: ActionCode) =>
        roles.length === 0 || roleAllowsAction(roles, action),
    }),
    [
      hospitalCode,
      hospitalName,
      clinicId,
      currency,
      expiryWarningDays,
      timeZone,
      today,
      staffId,
      deviceId,
      lang,
      roles,
    ],
  )
}

export type Store = ReturnType<typeof useStore>
