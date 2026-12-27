import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { Tabs } from '@/components/shared/Tabs'
import { useAppHeader } from '@/lib/appHeaderContext'
import {
  hospitalPath,
  moduleListToSettings,
  normalizeHospitalCode,
} from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import {
  SettingsSectionProvider,
  type LeaveGuardFn,
} from '@/features/settings/settingsContext'
import { useI18nNamespaces } from '@/i18n'
import { retryableLazy } from '@/lib/lazyWithRetry'

type SettingsTab =
  'hospital' | 'staff' | 'services' | 'drugs' | 'prices' | 'computers' | 'about'

const HospitalLazy = retryableLazy(
  () => import('@/features/settings/sections/HospitalSection'),
)
const StaffLazy = retryableLazy(
  () => import('@/features/settings/sections/StaffSection'),
)
const ServicesLazy = retryableLazy(
  () => import('@/features/settings/sections/ServicesSection'),
)
const DrugsLazy = retryableLazy(
  () => import('@/features/settings/sections/DrugsSection'),
)
const PricesLazy = retryableLazy(
  () => import('@/features/settings/sections/PricesSection'),
)
const ProductDetailLazy = retryableLazy(
  () => import('@/features/settings/sections/ProductDetailSection'),
)
const ComputersLazy = retryableLazy(
  () => import('@/features/settings/sections/ComputersSection'),
)
const AboutLazy = retryableLazy(
  () => import('@/features/settings/sections/AboutSection'),
)

const HospitalSection = HospitalLazy.Component
const StaffSection = StaffLazy.Component
const ServicesSection = ServicesLazy.Component
const DrugsSection = DrugsLazy.Component
const PricesSection = PricesLazy.Component
const ProductDetailSection = ProductDetailLazy.Component
const ComputersSection = ComputersLazy.Component
const AboutSection = AboutLazy.Component

function PharmacyOnlyRoute({
  clinicLoaded,
  hasPharmacy,
  hospitalCode,
  children,
}: {
  clinicLoaded: boolean
  hasPharmacy: boolean
  hospitalCode: string
  children: ReactNode
}) {
  if (!clinicLoaded) return <LoadingRows rows={4} />
  if (!hasPharmacy) {
    return (
      <Navigate to={hospitalPath(hospitalCode, 'settings/hospital')} replace />
    )
  }
  return <>{children}</>
}

export function SettingsPage() {
  const i18nReady = useI18nNamespaces(['settings', 'inventory'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <SettingsPageContent />
}

function SettingsPageContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['settings', 'common'])
  const { hasAppHeader, setHeader } = useAppHeader()
  const location = useLocation()
  const navigate = useNavigate()
  const clinic = useHospitalRecord(normalizedCode)

  const clinicLoaded = clinic !== undefined
  const hasPharmacy = clinic
    ? moduleListToSettings(clinic.modules).pharmacy
    : false

  const [headerAction, setHeaderAction] = useState<ReactNode | null>(null)
  const leaveGuardRef = useRef<LeaveGuardFn | null>(null)

  const registerLeaveGuard = useCallback((fn: LeaveGuardFn | null) => {
    leaveGuardRef.current = fn
  }, [])

  const settingsBasePath = hospitalPath(normalizedCode, 'settings')
  const subPath = location.pathname.startsWith(settingsBasePath)
    ? location.pathname.slice(settingsBasePath.length).replace(/^\/+|\/+$/g, '')
    : ''
  const firstSegment = subPath.split('/')[0] ?? ''
  const isProductDetail = firstSegment === 'products'

  const activeTab: SettingsTab =
    firstSegment === 'staff' ||
    firstSegment === 'services' ||
    firstSegment === 'computers' ||
    firstSegment === 'about'
      ? firstSegment
      : firstSegment === 'drugs' || firstSegment === 'prices'
        ? clinicLoaded && !hasPharmacy
          ? 'hospital'
          : firstSegment
        : 'hospital'

  const tabOptions: ChoiceOption<SettingsTab>[] = useMemo(() => {
    const items: ChoiceOption<SettingsTab>[] = [
      { value: 'hospital', label: t('settings:tabs.hospital') },
      { value: 'staff', label: t('settings:tabs.staff') },
      { value: 'services', label: t('settings:tabs.services') },
    ]
    if (hasPharmacy) {
      items.push(
        { value: 'drugs', label: t('settings:tabs.drugs') },
        { value: 'prices', label: t('settings:tabs.prices') },
      )
    }
    items.push(
      { value: 'computers', label: t('settings:tabs.computers') },
      { value: 'about', label: t('settings:tabs.about') },
    )
    return items
  }, [hasPharmacy, t])

  const handleSelectTab = (nextTab: SettingsTab) => {
    if (nextTab === activeTab) return
    const performNavigate = () => {
      setHeaderAction(null)
      void navigate(hospitalPath(normalizedCode, `settings/${nextTab}`))
    }
    const guard = leaveGuardRef.current
    if (!guard) {
      performNavigate()
      return
    }
    void Promise.resolve(guard()).then((allowed) => {
      if (allowed) {
        performNavigate()
      }
    })
  }

  const selectTabRef = useRef(handleSelectTab)
  useEffect(() => {
    selectTabRef.current = handleSelectTab
  })
  const contextValue = useMemo(
    () => ({
      setHeaderAction,
      registerLeaveGuard,
      openAbout: () => selectTabRef.current('about'),
    }),
    [registerLeaveGuard],
  )

  const routesNode = (
    <PanelErrorBoundary
      resetKey={`${normalizedCode}:settings:${subPath}`}
      title={t('common:shell.panelErrorTitle')}
      body={t('common:shell.panelErrorBody')}
      retryLabel={t('common:actions.tryAgain')}
    >
      <Suspense fallback={<LoadingRows rows={5} />}>
        <Routes>
          <Route
            index
            element={
              <Navigate
                to={hospitalPath(normalizedCode, 'settings/hospital')}
                replace
              />
            }
          />
          <Route path="hospital" element={<HospitalSection />} />
          <Route path="staff" element={<StaffSection />} />
          <Route path="services" element={<ServicesSection />} />
          <Route
            path="drugs"
            element={
              <PharmacyOnlyRoute
                clinicLoaded={clinicLoaded}
                hasPharmacy={hasPharmacy}
                hospitalCode={normalizedCode}
              >
                <DrugsSection />
              </PharmacyOnlyRoute>
            }
          />
          <Route
            path="prices"
            element={
              <PharmacyOnlyRoute
                clinicLoaded={clinicLoaded}
                hasPharmacy={hasPharmacy}
                hospitalCode={normalizedCode}
              >
                <PricesSection />
              </PharmacyOnlyRoute>
            }
          />
          <Route
            path="products/:productId"
            element={
              <PharmacyOnlyRoute
                clinicLoaded={clinicLoaded}
                hasPharmacy={hasPharmacy}
                hospitalCode={normalizedCode}
              >
                <ProductDetailSection />
              </PharmacyOnlyRoute>
            }
          />
          <Route path="computers" element={<ComputersSection />} />
          <Route path="about" element={<AboutSection />} />
          <Route
            path="*"
            element={
              <Navigate
                to={hospitalPath(normalizedCode, 'settings/hospital')}
                replace
              />
            }
          />
        </Routes>
      </Suspense>
    </PanelErrorBoundary>
  )

  const isCatalogTab = activeTab === 'services' || activeTab === 'drugs'
  const headerTitle = hasAppHeader
    ? isCatalogTab
      ? t('common:menu.servicesAndDrugs')
      : t(`settings:tabs.${activeTab}`)
    : t('settings:title')

  useEffect(() => {
    if (!hasAppHeader || isProductDetail) return
    setHeader({ title: headerTitle, actions: headerAction ?? undefined })
  }, [hasAppHeader, isProductDetail, headerTitle, headerAction, setHeader])

  return (
    <SettingsSectionProvider value={contextValue}>
      {isProductDetail ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{routesNode}</div>
      ) : (
        <ListPage
          hideHeader={hasAppHeader}
          title={headerTitle}
          action={headerAction}
          scrollBody={false}
          controls={
            hasAppHeader ? (
              isCatalogTab && hasPharmacy ? (
                <Tabs<'services' | 'drugs'>
                  ariaLabel={t('common:menu.servicesAndDrugs')}
                  equalWidth={false}
                  options={[
                    { value: 'services', label: t('settings:tabs.services') },
                    { value: 'drugs', label: t('settings:tabs.drugs') },
                  ]}
                  value={activeTab}
                  onChange={(next) => handleSelectTab(next)}
                />
              ) : undefined
            ) : (
              <Choice<SettingsTab>
                ariaLabel={t('settings:title')}
                options={tabOptions}
                value={activeTab}
                onChange={handleSelectTab}
              />
            )
          }
        >
          {routesNode}
        </ListPage>
      )}
    </SettingsSectionProvider>
  )
}
