import { Navigate, Route, Routes, useParams } from 'react-router'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { BillView } from '@/features/cashier/BillView'
import { CashierHomeView } from '@/features/cashier/CashierHomeView'

export function CashierPage() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<CashierHomeView />} />
      <Route path="bill/:visitId" element={<BillView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'cashier')} replace />}
      />
    </Routes>
  )
}
