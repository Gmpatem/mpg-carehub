import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router'
import { AppShell } from '@/app/AppShell'
import { BrowserCheck } from '@/app/BrowserCheck'
import { getEnabledMenuItems, type ModuleSettings } from '@/app/modules'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  hospitalPath,
  moduleListToSettings,
  normalizeHospitalCode,
} from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

const includeGallery = import.meta.env.DEV || import.meta.env.MODE === 'test'

const LazyGalleryPage = includeGallery
  ? lazy(() => import('@/app/GalleryPage'))
  : null

function HospitalRedirect({
  modulesOverride,
}: {
  modulesOverride?: ModuleSettings
}) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(normalized)
  const effectiveModules =
    modulesOverride ??
    moduleListToSettings(
      clinic?.modules ?? [
        'cashier',
        'patients',
        'pharmacy',
        'inventory',
        'reports',
        'settings',
      ],
    )
  const firstPath = getEnabledMenuItems(effectiveModules)[0]?.path ?? 'cashier'
  return <Navigate to={hospitalPath(normalized, firstPath)} replace />
}

function HospitalModuleRoute({
  entry,
  modulesOverride,
}: {
  entry: ReturnType<typeof getEnabledMenuItems>[number]
  modulesOverride?: ModuleSettings
}) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(normalized)
  const effectiveModules =
    modulesOverride ??
    moduleListToSettings(
      clinic?.modules ?? [
        'cashier',
        'patients',
        'pharmacy',
        'inventory',
        'reports',
        'settings',
      ],
    )
  const enabled = getEnabledMenuItems(effectiveModules)
  if (!enabled.some((item) => item.id === entry.id)) {
    const firstPath = enabled[0]?.path ?? 'cashier'
    return <Navigate to={hospitalPath(normalized, firstPath)} replace />
  }
  return <entry.Component />
}

export interface AppProps {
  modules?: ModuleSettings
}

export function App({ modules }: AppProps) {
  const allMenuItems = getEnabledMenuItems({
    cashier: true,
    patients: true,
    pharmacy: true,
    inventory: true,
    reports: true,
    settings: true,
  })

  return (
    <BrowserCheck>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HospitalCodePage />} />

            <Route path="/h/:code" element={<AppShell modules={modules} />}>
              <Route
                index
                element={<HospitalRedirect modulesOverride={modules} />}
              />
              {allMenuItems.map((entry) => (
                <Route
                  key={entry.id}
                  path={entry.path}
                  element={
                    <HospitalModuleRoute
                      entry={entry}
                      modulesOverride={modules}
                    />
                  }
                />
              ))}
              <Route
                path="*"
                element={<HospitalRedirect modulesOverride={modules} />}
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
