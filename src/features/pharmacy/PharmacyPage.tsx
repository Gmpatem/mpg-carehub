import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { AskStorePage } from '@/features/pharmacy/AskStorePage'
import { NewListPage } from '@/features/pharmacy/NewListPage'
import type { PatientTools } from '@/features/pharmacy/patientTools'
import { PharmacyWorkspace } from '@/features/pharmacy/PharmacyWorkspace'
import { useI18nNamespaces } from '@/i18n'

export function PharmacyPage({ patients }: { patients: PatientTools }) {
  const { code = '' } = useParams()
  const ready = useI18nNamespaces([
    'pharmacy',
    'cashier',
    'inventory',
    'patients',
  ])
  if (!ready) return <LoadingRows rows={6} />

  const home = hospitalPath(normalizeHospitalCode(code), 'pharmacy')
  const waiting = <PharmacyWorkspace patients={patients} />
  return (
    <Routes>
      <Route index element={waiting} />
      <Route path="dispense/:visitId" element={waiting} />
      <Route path="new" element={<NewListPage patients={patients} />} />
      <Route path="ask-store" element={<AskStorePage />} />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  )
}
