import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AppShell } from '@/app/AppShell'
import { BrowserCheck } from '@/app/BrowserCheck'
import { getEnabledModules } from '@/app/modules'
import { TooltipProvider } from '@/components/ui/tooltip'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

const includeGallery = import.meta.env.DEV || import.meta.env.MODE === 'test'

const LazyGalleryPage = includeGallery
  ? lazy(() => import('@/app/GalleryPage'))
  : null

export function App() {
  const enabledModules = getEnabledModules()
  const firstPath = enabledModules[0]?.path ?? 'cashier'

  return (
    <BrowserCheck>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HospitalCodePage />} />

            <Route path="/h/:code" element={<AppShell />}>
              <Route index element={<Navigate to={firstPath} replace />} />
              {enabledModules.map((mod) => (
                <Route
                  key={mod.id}
                  path={mod.path}
                  element={<mod.Component />}
                />
              ))}
              <Route path="*" element={<Navigate to={firstPath} replace />} />
            </Route>

            {LazyGalleryPage ? (
              <Route
                path="/gallery"
                element={
                  <Suspense fallback={null}>
                    <LazyGalleryPage />
                  </Suspense>
                }
              />
            ) : null}

            <Route path="*" element={<HospitalCodePage invalidAddress />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </BrowserCheck>
  )
}

export default App
