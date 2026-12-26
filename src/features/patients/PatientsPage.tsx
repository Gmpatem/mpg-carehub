import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { PatientDetailView } from '@/features/patients/PatientDetailView'
import { PatientListView } from '@/features/patients/PatientListView'
import { PatientNewView } from '@/features/patients/PatientNewView'
import { useI18nNamespaces } from '@/i18n'

export function PatientsPage() {
  const i18nReady = useI18nNamespaces(['patients', 'cashier'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <PatientsPageContent />
}

function PatientsPageContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<PatientListView />} />
      <Route path="new" element={<PatientNewView />} />
      <Route path=":patientId" element={<PatientDetailView />} />
      <Route
        path="*"
        element={
          <Navigate to={hospitalPath(normalizedCode, 'patients')} replace />
        }
      />
    </Routes>
  )
}

export default PatientsPage
