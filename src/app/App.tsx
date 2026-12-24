import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router'
import { AppShell } from '@/app/AppShell'
import { BrowserCheck } from '@/app/BrowserCheck'
import {
  DEFAULT_MODULES,
  getEnabledMenuItems,
  type ModuleSettings,
} from '@/app/modules'
import { TooltipProvider } from '@/components/ui/tooltip'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

const includeGallery = import.meta.env.DEV || import.meta.env.MODE === 'test'

const LazyGalleryPage = includeGallery
  ? lazy(() => import('@/app/GalleryPage'))
  : null

function HospitalRedirect({ firstPath }: { firstPath: string }) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  return <Navigate to={hospitalPath(normalized, firstPath)} replace />
}

export interface AppProps {
  modules?: ModuleSettings
}

export function App({ modules = DEFAULT_MODULES }: AppProps) {
  const enabledMenuItems = getEnabledMenuItems(modules)
  const firstPath = enabledMenuItems[0]?.path ?? 'cashier'

  return (
    <BrowserCheck>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HospitalCodePage />} />

            <Route path="/h/:code" element={<AppShell modules={modules} />}>
              <Route
                index
                element={<HospitalRedirect firstPath={firstPath} />}
              />
              {enabledMenuItems.map((entry) => (
                <Route
                  key={entry.id}
                  path={entry.path}
                  element={<entry.Component />}
                />
              ))}
              <Route
                path="*"
                element={<HospitalRedirect firstPath={firstPath} />}
              />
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
