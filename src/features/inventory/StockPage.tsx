import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { StoreWorkspace } from '@/features/inventory/StoreWorkspace'
import { useI18nNamespaces } from '@/i18n'

const CountPage = lazy(() =>
  import('@/features/inventory/CountPage').then((m) => ({
    default: m.CountPage,
  })),
)
const OpeningCountsPage = lazy(() =>
  import('@/features/inventory/OpeningCountsPage').then((m) => ({
    default: m.OpeningCountsPage,
  })),
)

export function StockPage() {
  const i18nReady = useI18nNamespaces(['inventory'])
  if (!i18nReady) return <LoadingRows rows={6} />
  return (
    <Suspense fallback={<LoadingRows rows={6} />}>
      <Routes>
        <Route path="count" element={<CountPage />} />
        <Route path="prices" element={<OpeningCountsPage />} />
        <Route path="*" element={<StoreWorkspace />} />
      </Routes>
    </Suspense>
  )
}
