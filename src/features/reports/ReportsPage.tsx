import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { ReportPage } from '@/components/shared/ReportPage'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import {
  useOpenIssuesCount,
  useReportsStaffAndSyncMeta,
  useWaitingCashCount,
} from '@/db/reports'
import { canReceiveCashForClinic } from '@/rules/permissions'
import {
  ReportsLayoutProvider,
  type ReportsExportSpec,
} from '@/features/reports/reportsContext'
import { Button } from '@/components/ui/button'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { exportReportToExcel } from '@/lib/exportExcel'
import {
  formatLastSyncRelative,
  formatTime,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { retryableLazy } from '@/lib/lazyWithRetry'

type ReportsTab =
  | 'to-receive'
  | 'overview'
  | 'live'
  | 'money'
  | 'debts'
  | 'closings'
  | 'stock'
  | 'stock-checks'
  | 'activity'
  | 'issues'

interface ReportsOutletContext {
  activeStaffId?: string
  activeStaffRoles?: string[]
  isOnline?: boolean
}

const ToReceiveLazy = retryableLazy(() =>
  import('@/features/reports/ToReceiveSection').then((m) => ({
    default: m.ToReceiveSection,
  })),
)
const OverviewLazy = retryableLazy(() =>
  import('@/features/reports/OverviewSection').then((m) => ({
    default: m.OverviewSection,
  })),
)
const OfficeHomeLazy = retryableLazy(() =>
  import('@/features/reports/OfficeHomeView').then((m) => ({
    default: m.OfficeHomeView,
  })),
)
const LiveLazy = retryableLazy(() =>
  import('@/features/reports/LiveSection').then((m) => ({
    default: m.LiveSection,
  })),
)
const MoneyLazy = retryableLazy(() =>
  import('@/features/reports/MoneySection').then((m) => ({
    default: m.MoneySection,
  })),
)
const DebtsLazy = retryableLazy(() =>
  import('@/features/reports/DebtsSection').then((m) => ({
    default: m.DebtsSection,
  })),
)
const ClosingsLazy = retryableLazy(() =>
  import('@/features/reports/ClosingsSection').then((m) => ({
    default: m.ClosingsSection,
  })),
)
const StockLazy = retryableLazy(() =>
  import('@/features/reports/StockReportSection').then((m) => ({
    default: m.StockReportSection,
  })),
)
const StockChecksLazy = retryableLazy(() =>
  import('@/features/reports/StockChecksSection').then((m) => ({
    default: m.StockChecksSection,
  })),
)
const ActivityLazy = retryableLazy(() =>
  import('@/features/reports/ActivityLogSection').then((m) => ({
    default: m.ActivityLogSection,
  })),
)
const IssuesLazy = retryableLazy(() =>
  import('@/features/reports/IssuesSection').then((m) => ({
    default: m.IssuesSection,
  })),
)
const MissingPricesLazy = retryableLazy(() =>
  import('@/features/reports/MissingPricesSection').then((m) => ({
    default: m.MissingPricesSection,
  })),
)

const ToReceiveSection = ToReceiveLazy.Component
const OverviewSection = OverviewLazy.Component
const OfficeHomeView = OfficeHomeLazy.Component
const LiveSection = LiveLazy.Component
const MoneySection = MoneyLazy.Component
const DebtsSection = DebtsLazy.Component
const ClosingsSection = ClosingsLazy.Component
const StockReportSection = StockLazy.Component
const StockChecksSection = StockChecksLazy.Component
const ActivityLogSection = ActivityLazy.Component
const IssuesSection = IssuesLazy.Component
const MissingPricesSection = MissingPricesLazy.Component

export function ReportsPage() {
  const i18nReady = useI18nNamespaces(['reports', 'cashier'])
  if (!i18nReady) {
    return <LoadingRows rows={6} />
  }
  return <ReportsPageContent />
}

function ReportsPageContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['reports', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const location = useLocation()
  const navigate = useNavigate()
  const outletCtx = useOutletContext<ReportsOutletContext | undefined>()
  const { hasAppHeader, setHeader } = useAppHeader()

  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const openIssuesCount = useOpenIssuesCount(normalizedCode, clinicId)
  const waitingCashCount = useWaitingCashCount(
    normalizedCode,
    clinic ?? undefined,
  )
  const meta = useReportsStaffAndSyncMeta(normalizedCode, clinicId)

  const [heading, setHeading] = useState(t('reports:title'))
  const basePath = hospitalPath(normalizedCode, 'reports')
  const subPath = location.pathname.startsWith(basePath)
    ? location.pathname.slice(basePath.length).replace(/^\/+|\/+$/g, '')
    : ''
  const firstSegment = subPath.split('/')[0] ?? ''
  const isHomeRouteCheck = firstSegment === '' || firstSegment === 'overview'
  const [exportSpec, setExportSpec] = useState<ReportsExportSpec | null>(null)
  const [exporting, setExporting] = useState(false)
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true)
    const onOffline = () => setBrowserOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const isOnline = outletCtx?.isOnline ?? browserOnline
  const activeRoles = outletCtx?.activeStaffRoles ?? []
  const isAdmin = Boolean(activeRoles.includes('admin'))
  const canSetMissingPrice =
    isAdmin ||
    Boolean(activeRoles.includes('accountant')) ||
    Boolean(activeRoles.includes('treasurer'))
  const isReceiver = canReceiveCashForClinic(
    activeRoles,
    clinic?.cash_handover_receiver ?? 'both',
  )
  const activeStaffId = outletCtx?.activeStaffId ?? ''

  const contextValue = useMemo(() => ({ setHeading, setExportSpec }), [])

  const activeTab: ReportsTab =
    firstSegment === 'to-receive' ||
    firstSegment === 'live' ||
    firstSegment === 'money' ||
    firstSegment === 'debts' ||
    firstSegment === 'closings' ||
    firstSegment === 'stock' ||
    firstSegment === 'stock-checks' ||
    firstSegment === 'activity' ||
    firstSegment === 'issues'
      ? firstSegment
      : isReceiver
        ? 'to-receive'
        : 'overview'

  const tabOptions: ChoiceOption<ReportsTab>[] = useMemo(
    () => [
      ...(isReceiver
        ? [
            {
              value: 'to-receive' as const,
              label:
                waitingCashCount > 0
                  ? t('reports:tabs.toReceiveCount', {
                      count: waitingCashCount,
                    })
                  : t('reports:tabs.toReceive'),
            },
          ]
        : []),
      { value: 'overview', label: t('reports:tabs.overview') },
      { value: 'live', label: t('reports:tabs.live') },
      { value: 'money', label: t('reports:tabs.money') },
      { value: 'debts', label: t('reports:tabs.debts') },
      { value: 'closings', label: t('reports:tabs.closings') },
      { value: 'stock', label: t('reports:tabs.stock') },
      { value: 'stock-checks', label: t('reports:tabs.stockChecks') },
      { value: 'activity', label: t('reports:tabs.activity') },
      {
        value: 'issues',
        label:
          openIssuesCount > 0
            ? t('reports:tabs.issuesCount', { count: openIssuesCount })
            : t('reports:tabs.issues'),
      },
    ],
    [openIssuesCount, t],
  )

  const handleExport = useCallback(async () => {
    if (!exportSpec || exporting) return
    setExporting(true)
    try {
      await exportReportToExcel(exportSpec.fileName, exportSpec.sheets)
      appFeedback.showToast({
        message: t('reports:exportDone', { name: heading }),
      })
    } catch {
      appFeedback.showToast({
        message: t('reports:exportError'),
      })
    } finally {
      setExporting(false)
    }
  }, [exportSpec, exporting, heading, t])

  useEffect(() => {
    if (!hasAppHeader || isHomeRouteCheck) return
    setHeader({
      title: heading,
      actions: exportSpec ? (
        <Button
          variant="other"
          loading={exporting}
          onClick={() => void handleExport()}
        >
          {t('reports:exportExcel')}
        </Button>
      ) : undefined,
    })
  }, [
    hasAppHeader,
    isHomeRouteCheck,
    heading,
    exportSpec,
    exporting,
    handleExport,
    setHeader,
    t,
  ])

  if (!clinic) {
    return <LoadingRows rows={6} />
  }

  const todayDateKey = todayIsoDateInTimeZone(new Date(), clinic.time_zone)
  const lastSyncTime = meta?.lastSyncAt
    ? formatTime(meta.lastSyncAt, lang, clinic.time_zone)
    : ''

  const staleDevice = (meta?.devices ?? []).find((d) => {
    if (!d.last_seen) return false
    const ageMs = Date.now() - Date.parse(d.last_seen)
    return ageMs > 12 * 60 * 60 * 1000
  })

  const isHomeRoute =
    hasAppHeader && (firstSegment === '' || firstSegment === 'overview')

  const innerRoutes = (
    <PanelErrorBoundary
      resetKey={`${normalizedCode}:reports:${subPath}`}
      title={t('common:shell.panelErrorTitle')}
      body={t('common:shell.panelErrorBody')}
      retryLabel={t('common:actions.tryAgain')}
    >
      <Suspense fallback={<LoadingRows rows={6} />}>
        <Routes>
          <Route
            index
            element={
              hasAppHeader ? (
                <OfficeHomeView
                  hospitalCode={normalizedCode}
                  clinic={clinic}
                  todayDateKey={todayDateKey}
                  roles={activeRoles}
                  isOnline={isOnline}
                />
              ) : (
                <Navigate
                  to={hospitalPath(
                    normalizedCode,
                    isReceiver ? 'reports/to-receive' : 'reports/overview',
                  )}
                  replace
                />
              )
            }
          />
          <Route
            path="to-receive"
            element={
              <ToReceiveSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="overview"
            element={
              hasAppHeader ? (
                <OfficeHomeView
                  hospitalCode={normalizedCode}
                  clinic={clinic}
                  todayDateKey={todayDateKey}
                  roles={activeRoles}
                  isOnline={isOnline}
                />
              ) : (
                <OverviewSection
                  hospitalCode={normalizedCode}
                  clinic={clinic}
                  todayDateKey={todayDateKey}
                />
              )
            }
          />
          <Route
            path="live"
            element={
              <LiveSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                activeStaffId={activeStaffId}
                todayDateKey={todayDateKey}
                isOnline={isOnline}
              />
            }
          />
          <Route
            path="money"
            element={
              <MoneySection
                hospitalCode={normalizedCode}
                clinic={clinic}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="debts"
            element={
              <DebtsSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="closings"
            element={
              <ClosingsSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="stock"
            element={
              <StockReportSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="stock-checks"
            element={
              <StockChecksSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                staffId={activeStaffId}
                staffRoles={outletCtx?.activeStaffRoles ?? []}
              />
            }
          />
          <Route
            path="activity"
            element={
              <ActivityLogSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                activeStaffId={activeStaffId}
                todayDateKey={todayDateKey}
              />
            }
          />
          <Route
            path="issues"
            element={
              <IssuesSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                activeStaffId={activeStaffId}
                isAdmin={isAdmin}
              />
            }
          />
          <Route
            path="missing-prices"
            element={
              <MissingPricesSection
                hospitalCode={normalizedCode}
                clinic={clinic}
                activeStaffId={activeStaffId}
                isAdmin={canSetMissingPrice}
              />
            }
          />
          <Route
            path="*"
            element={
              <Navigate
                to={hospitalPath(normalizedCode, 'reports/overview')}
                replace
              />
            }
          />
        </Routes>
      </Suspense>
    </PanelErrorBoundary>
  )

  if (isHomeRoute) {
    return (
      <ReportsLayoutProvider value={contextValue}>
        {innerRoutes}
      </ReportsLayoutProvider>
    )
  }

  return (
    <ReportsLayoutProvider value={contextValue}>
      <ReportPage
        hideHeader={hasAppHeader}
        title={heading}
        subtitle={t('reports:updatedAt', {
          time:
            lastSyncTime ||
            formatTime(new Date().toISOString(), lang, clinic.time_zone),
          currency: clinic.currency,
        })}
        action={
          exportSpec ? (
            <Button
              type="button"
              variant="main"
              loading={exporting}
              onClick={() => void handleExport()}
            >
              {t('reports:exportExcel')}
            </Button>
          ) : undefined
        }
        controls={
          hasAppHeader ? undefined : (
            <Choice<ReportsTab>
              ariaLabel={t('reports:title')}
              options={tabOptions}
              value={activeTab}
              onChange={(next) =>
                void navigate(hospitalPath(normalizedCode, `reports/${next}`))
              }
            />
          )
        }
      >
        {!isOnline ? (
          <Notice
            tone="warn"
            title={t('reports:offlineTitle')}
            body={
              lastSyncTime
                ? t('reports:offlineBody', { time: lastSyncTime })
                : t('reports:offlineNoSync')
            }
          />
        ) : null}

        {staleDevice && activeTab !== 'activity' && activeTab !== 'live' ? (
          <Notice
            tone="info"
            title={t('reports:staleSyncTitle')}
            body={t('reports:staleSyncBody', {
              device: staleDevice.label,
              when: formatLastSyncRelative(
                staleDevice.last_seen,
                lang,
                clinic.time_zone,
              ),
            })}
          />
        ) : null}

        {innerRoutes}
      </ReportPage>
    </ReportsLayoutProvider>
  )
}
