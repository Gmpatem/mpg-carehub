import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useParams,
} from 'react-router'
import { AppShell } from '@/app/AppShell'
import { BrowserCheck } from '@/app/BrowserCheck'
import {
  getEnabledMenuItems,
  isSubPathAllowedForMenu,
  type ModuleSettings,
} from '@/app/modules'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { TooltipProvider } from '@/components/ui/tooltip'
import { retryableLazy } from '@/lib/lazyWithRetry'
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

const LazyGalleryHandle = includeGallery
  ? retryableLazy(() => import('@/app/GalleryPage'))
  : null
const LazyGalleryPage = LazyGalleryHandle?.Component ?? null

function HospitalRedirect({
  modulesOverride,
  activeRoles,
  clinicIsSample,
}: {
  modulesOverride?: ModuleSettings
  activeRoles?: readonly string[]
  clinicIsSample?: boolean
}) {
  const { code = '' } = useParams()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(modulesOverride ? '' : normalized)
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
      clinicIsSample ?? Boolean(clinic?.is_sample),
    )[0]?.path ?? 'cashier'
  return <Navigate to={hospitalPath(normalized, firstPath)} replace />
}

function HospitalModuleRoute({
  entry,
  modulesOverride,
  activeRoles,
  clinicIsSample,
}: {
  entry: ReturnType<typeof getEnabledMenuItems>[number]
  modulesOverride?: ModuleSettings
  activeRoles?: readonly string[]
  clinicIsSample?: boolean
}) {
  const { code = '' } = useParams()
  const location = useLocation()
  const normalized = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(modulesOverride ? '' : normalized)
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
    clinicIsSample ?? Boolean(clinic?.is_sample),
  )
  const prefix = hospitalPath(normalized)
  const subPath = location.pathname.startsWith(prefix)
    ? location.pathname.slice(prefix.length).replace(/^\/+/, '')
    : entry.path
  if (
    !enabled.some((item) => item.id === entry.id) &&
    !isSubPathAllowedForMenu(subPath, enabled, activeRoles)
  ) {
    const firstPath = enabled[0]?.path ?? 'cashier'
    return <Navigate to={hospitalPath(normalized, firstPath)} replace />
  }
  return (
    <Suspense fallback={null}>
      <entry.Component />
    </Suspense>
  )
}

export interface AppProps {
  modules?: ModuleSettings
  initialUnlockedStaff?: LocalStaffAuthRecord
}

export function App({ modules, initialUnlockedStaff }: AppProps) {
  const { t } = useTranslation(['common'])
  const [unlockedRoles, setUnlockedRoles] = useState<string[] | undefined>(
    initialUnlockedStaff?.roles,
  )
  const [clinicState, setClinicState] = useState<{
    modules: ModuleSettings
    isSample: boolean
  } | null>(null)
  const effectiveRouteModules = modules ?? clinicState?.modules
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
        <PanelErrorBoundary
          resetKey="app-root"
          centered
          title={t('common:shell.panelErrorTitle')}
          body={t('common:shell.panelErrorBody')}
          retryLabel={t('common:actions.tryAgain')}
        >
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
                    onClinicModulesChange={setClinicState}
                  />
                }
              >
                <Route
                  index
                  element={
                    <HospitalRedirect
                      modulesOverride={effectiveRouteModules}
                      activeRoles={unlockedRoles}
                      clinicIsSample={clinicState?.isSample}
                    />
                  }
                />
                {allMenuItems.map((entry) => (
                  <Route
                    key={entry.id}
                    path={
                      entry.hasNestedRoutes ? `${entry.path}/*` : entry.path
                    }
                    element={
                      <HospitalModuleRoute
                        entry={entry}
                        modulesOverride={effectiveRouteModules}
                        activeRoles={unlockedRoles}
                        clinicIsSample={clinicState?.isSample}
                      />
                    }
                  />
                ))}
                <Route
                  path="*"
                  element={
                    <HospitalRedirect
                      modulesOverride={effectiveRouteModules}
                      activeRoles={unlockedRoles}
                      clinicIsSample={clinicState?.isSample}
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
        </PanelErrorBoundary>
      </TooltipProvider>
    </BrowserCheck>
  )
}

export default App
