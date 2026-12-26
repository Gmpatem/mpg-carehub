import { Navigate, Route, Routes, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { CountStockView } from '@/features/inventory/CountStockView'
import { DeliveriesView } from '@/features/inventory/DeliveriesView'
import { OpeningCountsView } from '@/features/inventory/OpeningCountsView'
import { ProductStockView } from '@/features/inventory/ProductStockView'
import { ReceiveStockView } from '@/features/inventory/ReceiveStockView'
import { SendOutStockView } from '@/features/inventory/SendOutStockView'
import { StockListView } from '@/features/inventory/StockListView'
import { useI18nNamespaces } from '@/i18n'

export function StockPage() {
  const i18nReady = useI18nNamespaces(['inventory'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <StockPageContent />
}

function StockPageContent() {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)

  return (
    <Routes>
      <Route index element={<StockListView />} />
      <Route path="product/:productId" element={<ProductStockView />} />
      <Route path="deliveries" element={<DeliveriesView />} />
      <Route path="deliveries/:documentId" element={<DeliveriesView />} />
      <Route path="receive" element={<ReceiveStockView />} />
      <Route path="send-out" element={<SendOutStockView />} />
      <Route path="count" element={<CountStockView />} />
      <Route path="prices" element={<OpeningCountsView />} />
      <Route
        path="*"
        element={<Navigate to={hospitalPath(normalized, 'stock')} replace />}
      />
    </Routes>
  )
}
