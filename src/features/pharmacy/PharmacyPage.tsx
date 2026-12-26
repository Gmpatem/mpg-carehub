import { Navigate, Route, Routes, useParams } from 'react-router'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { DispenseView } from '@/features/pharmacy/DispenseView'
import { NewListView } from '@/features/pharmacy/NewListView'
import { PharmacyWaitingView } from '@/features/pharmacy/PharmacyWaitingView'

export function PharmacyPage() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<PharmacyWaitingView />} />
      <Route path="new" element={<NewListView />} />
      <Route path="dispense/:visitId" element={<DispenseView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'pharmacy')} replace />}
      />
    </Routes>
  )
}
