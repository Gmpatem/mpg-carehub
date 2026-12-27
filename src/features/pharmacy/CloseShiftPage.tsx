import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Workspace } from '@/components/shared/Workspace'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalDevices } from '@/db/devices'
import { useHospitalRecord } from '@/db/hospital'
import { useActiveStaff } from '@/db/useActiveStaff'
import { CloseShift } from '@/features/pharmacy/CloseShift'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'

/** The closing of a pharmacist's shift, on its own page or under the cash. */
export function PharmacyShiftPart({ title }: { title?: string }) {
  const ready = useI18nNamespaces(['pharmacy'])
  const { code = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const navigate = useNavigate()
  const clinic = useHospitalRecord(hospitalCode)
  const { staffId, staffName, deviceId } = useActiveStaff(hospitalCode)
  const deviceLabel =
    useHospitalDevices(hospitalCode)?.currentComputer?.label ?? ''
  if (!ready || !clinic || !staffId) return <LoadingRows rows={5} />
  return (
    <CloseShift
      hospitalCode={hospitalCode}
      clinic={clinic}
      staffId={staffId}
      staffName={staffName}
      deviceId={deviceId}
      title={title}
      deviceLabel={deviceLabel}
      onBackToPharmacy={() =>
        void navigate(hospitalPath(hospitalCode, 'pharmacy'))
      }
    />
  )
}

export function PharmacyCloseShiftPage() {
  const { t } = useTranslation(['common'])
  const { setHeader } = useAppHeader()
  const title = t('common:menu.endShift')
  useEffect(() => {
    setHeader({ title, flush: true })
  }, [setHeader, title])
  return (
    <Workspace ariaLabel={title} cardClassName="flex-col overflow-y-auto">
      <PharmacyShiftPart />
    </Workspace>
  )
}
