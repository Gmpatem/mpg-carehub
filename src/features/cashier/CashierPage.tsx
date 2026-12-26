import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { AdmitView } from '@/features/cashier/AdmitView'
import { CashierWorkspace } from '@/features/cashier/CashierWorkspace'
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
      <Route index element={<CashierWorkspace />} />
      <Route path="new" element={<CashierWorkspace initialPopup="new" />} />
      <Route
        path="emergency"
        element={<CashierWorkspace initialPopup="emergency" />}
      />
      <Route path="bill/:visitId" element={<CashierWorkspace />} />
      <Route path="bill/:visitId/admit" element={<AdmitView />} />
      <Route path="bill/:visitId/discharge" element={<DischargeView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'cashier')} replace />}
      />
    </Routes>
  )
}
