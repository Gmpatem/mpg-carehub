import { Navigate, Route, Routes, useParams } from 'react-router'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { AdmitView } from '@/features/cashier/AdmitView'
import { BillView } from '@/features/cashier/BillView'
import { CashierHomeView } from '@/features/cashier/CashierHomeView'
import { DischargeView } from '@/features/cashier/DischargeView'

export function CashierPage() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<CashierHomeView />} />
      <Route path="bill/:visitId" element={<BillView />} />
      <Route path="bill/:visitId/admit" element={<AdmitView />} />
      <Route path="bill/:visitId/discharge" element={<DischargeView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'cashier')} replace />}
      />
    </Routes>
  )
}
