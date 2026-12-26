import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { AskStoreView } from '@/features/pharmacy/AskStoreView'
import { DispenseView } from '@/features/pharmacy/DispenseView'
import { NewListView } from '@/features/pharmacy/NewListView'
import { PharmacyWaitingView } from '@/features/pharmacy/PharmacyWaitingView'
import { useI18nNamespaces } from '@/i18n'

export function PharmacyPage() {
  const i18nReady = useI18nNamespaces(['pharmacy', 'cashier'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <PharmacyPageContent />
}

function PharmacyPageContent() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<PharmacyWaitingView />} />
      <Route path="new" element={<NewListView />} />
      <Route path="ask-store" element={<AskStoreView />} />
      <Route path="dispense/:visitId" element={<DispenseView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'pharmacy')} replace />}
      />
    </Routes>
  )
}
