import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { normalizeHospitalCode } from '@/config/hospital'
import { useActiveStaff } from '@/db/useActiveStaff'
import { CloseDayPage } from '@/features/cashier/CloseDayPage'
import {
  PharmacyCloseShiftPage,
  PharmacyShiftPart,
} from '@/features/pharmacy/CloseShiftPage'

/** Each person closes what they did: the cash, the pharmacy, or both. */
export function CloseShiftRoute() {
  const { code = '' } = useParams()
  const { t } = useTranslation(['common'])
  const { roles } = useActiveStaff(normalizeHospitalCode(code))
  const isPharmacist = roles.includes('pharmacist')
  if (isPharmacist && !roles.includes('cashier')) {
    return <PharmacyCloseShiftPage />
  }
  return (
    <CloseDayPage
      pharmacyPart={
        isPharmacist ? (
          <PharmacyShiftPart title={t('common:menu.pharmacyShift')} />
        ) : undefined
      }
    />
  )
}
