import { useState } from 'react'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router'
import { AppShell } from '@/app/AppShell'
import { BrowserCheck } from '@/app/BrowserCheck'
import { getEnabledMenuItems, type ModuleSettings } from '@/app/modules'
import { TooltipProvider } from '@/components/ui/tooltip'
import { initInstallPromptCapture } from '@/sync/device'

initInstallPromptCapture()
import {
  hospitalPath,
  moduleListToSettings,
  normalizeHospitalCode,
} from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import type { LocalStaffAuthRecord } from '@/db/types'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'

const includeGallery = import.meta.env.DEV || import.meta.env.MODE === 'test'

const LazyGalleryPage = includeGallery
  ? lazy(() => import('@/app/GalleryPage'))
  : null

function HospitalRedirect({
  modulesOverride,
  activeRoles,
}: {
  modulesOverride?: ModuleSettings
  activeRoles?: readonly string[]
}) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(normalized)
  if (clinic === undefined && !modulesOverride) {
    return null
  }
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
  const firstPath =
    getEnabledMenuItems(
      effectiveModules,
      activeRoles,
      Boolean(clinic?.is_sample),
    )[0]?.path ?? 'cashier'
  return <Navigate to={hospitalPath(normalized, firstPath)} replace />
}

function HospitalModuleRoute({
  entry,
  modulesOverride,
  activeRoles,
}: {
  entry: ReturnType<typeof getEnabledMenuItems>[number]
  modulesOverride?: ModuleSettings
  activeRoles?: readonly string[]
}) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(normalized)
  if (clinic === undefined && !modulesOverride) {
    return null
  }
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
  const enabled = getEnabledMenuItems(
    effectiveModules,
    activeRoles,
    Boolean(clinic?.is_sample),
  )
  if (!enabled.some((item) => item.id === entry.id)) {
    const firstPath = enabled[0]?.path ?? 'cashier'
    return <Navigate to={hospitalPath(normalized, firstPath)} replace />
  }
  return <entry.Component />
}

export interface AppProps {
  modules?: ModuleSettings
  initialUnlockedStaff?: LocalStaffAuthRecord
}

export function App({ modules, initialUnlockedStaff }: AppProps) {
  const [unlockedRoles, setUnlockedRoles] = useState<string[] | undefined>(
    initialUnlockedStaff?.roles,
  )
  const allMenuItems = getEnabledMenuItems(
    {
      cashier: true,
      patients: true,
      pharmacy: true,
      inventory: true,
      reports: true,
      settings: true,
    },
    undefined,
    true,
  )

  return (
    <BrowserCheck>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HospitalCodePage />} />

            <Route
              path="/h/:code"
              element={
                <AppShell
                  modules={modules}
                  initialUnlockedStaff={initialUnlockedStaff}
                  onUnlockedRolesChange={setUnlockedRoles}
                />
              }
            >
              <Route
                index
                element={
                  <HospitalRedirect
                    modulesOverride={modules}
                    activeRoles={unlockedRoles}
                  />
                }
              />
              {allMenuItems.map((entry) => (
                <Route
                  key={entry.id}
                  path={entry.path}
                  element={
                    <HospitalModuleRoute
                      entry={entry}
                      modulesOverride={modules}
                      activeRoles={unlockedRoles}
                    />
                  }
                />
              ))}
              <Route
                path="*"
                element={
                  <HospitalRedirect
                    modulesOverride={modules}
                    activeRoles={unlockedRoles}
                  />
                }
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
