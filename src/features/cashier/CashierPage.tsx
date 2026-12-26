import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { AdmitView } from '@/features/cashier/AdmitView'
import { BillView } from '@/features/cashier/BillView'
import { CashierHomeView } from '@/features/cashier/CashierHomeView'
import { DischargeView } from '@/features/cashier/DischargeView'
import { useI18nNamespaces } from '@/i18n'

export function CashierPage() {
  const i18nReady = useI18nNamespaces(['cashier', 'patients'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <CashierPageContent />
}

function CashierPageContent() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<CashierHomeView />} />
      <Route path="new" element={<CashierHomeView />} />
      <Route path="emergency" element={<CashierHomeView />} />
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
