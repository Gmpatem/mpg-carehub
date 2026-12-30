import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation, useNavigate, useParams } from 'react-router'
import {
  AppHeaderContext,
  type AppHeaderOverride,
} from '@/lib/appHeaderContext'
import {
  getEnabledMenuItems,
  isSubPathAllowedForMenu,
  preloadAllRouteModulesSequentially,
  preloadMenuRoute,
  type ModuleSettings,
} from '@/app/modules'
import {
  buildOfficeMenuEntries,
  hasOfficeRole,
  readStoredMenuCollapsed,
  writeStoredMenuCollapsed,
} from '@/app/officeMenu'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { ErrorState } from '@/components/shared/ErrorState'
import { appFeedback, FeedbackViewport } from '@/components/shared/FeedbackHost'
import { createBarcodeScannerListener } from '@/lib/scanner'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { NotificationBell } from '@/components/shared/NotificationBell'
import { PageHeader } from '@/components/shared/PageHeader'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { SideMenu, type SideMenuEntry } from '@/components/shared/SideMenu'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { deriveHospitalInitials } from '@/lib/brandIcons'
import { applyBrandColour, BRAND } from '@/config/brand'
import {
  hospitalPath,
  isValidHospitalCode,
  moduleListToSettings,
  normalizeHospitalCode,
  syncManifestLink,
  type HospitalBrand,
} from '@/config/hospital'
import { countUnsentOpsForStaff, useAuthOverview } from '@/db/authStore'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import {
  resolveHospitalSettings,
  useActiveReceiverRoles,
  useHospitalRecord,
  useOpenIssuesBadgeCount,
  useWaitingBillsBadgeCount,
  useWaitingCashBadgeCount,
} from '@/db/hospital'
import { useNotifications } from '@/db/notifications'
import { usePharmacyWaitingCount } from '@/db/pharmacyQueue'
import { canReceiveCashForClinic } from '@/rules/permissions'
import { startWaitingRequestsPoller } from '@/sync/mobileMoney'
import { requestPersistentStorage } from '@/db/persistence'
import type { ComputerConfig, LocalStaffAuthRecord } from '@/db/types'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'
import { LockScreen } from '@/features/auth/LockScreen'
import { LoginPage } from '@/features/auth/LoginPage'
import { retryableLazy } from '@/lib/lazyWithRetry'
import { formatTime } from '@/lib/format'

const LazyNotificationPanel = retryableLazy(() =>
  import('@/features/notifications/NotificationsDrawer').then((m) => ({
    default: m.NotificationsDrawer,
  })),
).Component

const choosePinHandle = retryableLazy(() =>
  import('@/features/auth/ChoosePinPage').then((m) => ({
    default: m.ChoosePinPage,
  })),
)
const setPasswordHandle = retryableLazy(() =>
  import('@/features/auth/SetPasswordPage').then((m) => ({
    default: m.SetPasswordPage,
  })),
)
const personMenuHandle = retryableLazy(() =>
  import('@/features/auth/PersonMenuDialog').then((m) => ({
    default: m.PersonMenuDialog,
  })),
)
const firstDownloadHandle = retryableLazy(() =>
  import('@/features/sync/FirstDownloadPage').then((m) => ({
    default: m.FirstDownloadPage,
  })),
)
const computerSetupHandle = retryableLazy(() =>
  import('@/features/auth/ComputerSetupPage').then((m) => ({
    default: m.ComputerSetupPage,
  })),
)
const connectionDialogHandle = retryableLazy(() =>
  import('@/features/sync/ConnectionDialog').then((m) => ({
    default: m.ConnectionDialog,
  })),
)

const LazyChoosePinPage = choosePinHandle.Component
const LazySetPasswordPage = setPasswordHandle.Component
const LazyPersonMenuDialog = personMenuHandle.Component
const LazyFirstDownloadPage = firstDownloadHandle.Component
const LazyComputerSetupPage = computerSetupHandle.Component
const LazyConnectionDialog = connectionDialogHandle.Component
import { hasI18nNamespaces, type AppLanguage } from '@/i18n'
import {
  resolveLandingSubPath,
  type ComputerDepartment,
} from '@/rules/computerSetup'
import { INACTIVITY_LOCK_MS } from '@/rules/pinLockout'
import { syncDeactivatedStaffFromDb } from '@/sync/auth'
import {
  loadHospitalBrand,
  readCachedHospitalBrand,
  syncFaviconLink,
  writeCachedHospitalBrand,
} from '@/sync/brand'
import {
  initInstallPromptCapture,
  registerComputerAndReserveNumbers,
} from '@/sync/device'
import { recordLocalAppError } from '@/sync/errors'
import {
  applyPwaUpdate,
  isLocalSaveActive,
  subscribePwaUpdate,
} from '@/sync/pwa'
import {
  disposeHospitalSyncEngine,
  getHospitalSyncEngine,
  useSyncSnapshot,
} from '@/sync/receiver'

/** New lines after an outage arrive one after the other; this is the quiet time before counting. */
const NEW_LINES_SETTLE_MS = 1500

type AuthSubFlow =
  | { kind: 'default' }
  | { kind: 'login'; prefillUsername?: string }
  | {
      kind: 'set_password'
      username: string
      oldPassword?: string
      tempAccessToken?: string
      staffId?: string
      isForcedFirstLogin: boolean
    }
  | { kind: 'choose_pin'; staffId: string; fromMenu?: boolean }

export function AppShell({
  modules,
  initialUnlockedStaff,
  onUnlockedRolesChange,
  onClinicModulesChange,
}: {
  modules?: ModuleSettings
  initialUnlockedStaff?: LocalStaffAuthRecord
  onUnlockedRolesChange?: (roles: string[] | undefined) => void
  onClinicModulesChange?: (
    info: { modules: ModuleSettings; isSample: boolean } | null,
  ) => void
}) {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const validSyntax = isValidHospitalCode(normalizedCode)
  const { t, i18n } = useTranslation(['common', 'auth'])
  const navigate = useNavigate()
  const location = useLocation()

  const clinicRecord = useHospitalRecord(normalizedCode)
  const resolvedHospital = clinicRecord
    ? resolveHospitalSettings(clinicRecord)
    : null
  const authOverview = useAuthOverview(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)

  const [unlockedStaff, setUnlockedStaff] =
    useState<LocalStaffAuthRecord | null>(() => initialUnlockedStaff ?? null)
  const activeReceiverRoles = useActiveReceiverRoles(
    normalizedCode,
    clinicRecord?.id ?? '',
  )
  const waitingCashBadge = useWaitingCashBadgeCount(
    normalizedCode,
    clinicRecord,
    Boolean(unlockedStaff) &&
      (canReceiveCashForClinic(
        unlockedStaff?.roles ?? [],
        clinicRecord?.cash_handover_receiver ?? 'accountant',
      ) ||
        Boolean(unlockedStaff?.roles?.includes('admin')) ||
        (clinicRecord?.cash_handover_receiver === 'accountant' &&
          !activeReceiverRoles?.hasAccountant &&
          Boolean(unlockedStaff?.roles?.includes('treasurer'))) ||
        (clinicRecord?.cash_handover_receiver === 'treasurer' &&
          !activeReceiverRoles?.hasTreasurer &&
          Boolean(unlockedStaff?.roles?.includes('accountant')))),
  )
  const openIssuesBadge = useOpenIssuesBadgeCount(
    normalizedCode,
    clinicRecord?.id ?? '',
    Boolean(unlockedStaff) && hasOfficeRole(unlockedStaff?.roles ?? []),
  )
  const waitingBillsBadge = useWaitingBillsBadgeCount(
    normalizedCode,
    clinicRecord?.id ?? '',
    clinicRecord?.time_zone ?? null,
    Boolean(unlockedStaff) &&
      Boolean(unlockedStaff?.roles?.includes('cashier')),
  )
  const waitingDrugsBadge = usePharmacyWaitingCount(
    normalizedCode,
    clinicRecord?.id ?? '',
    Boolean(unlockedStaff?.roles?.includes('pharmacist')),
  )
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({})
  const prevMenuOwnerRef = useRef<string>('')
  useEffect(() => {
    const owner = unlockedStaff
      ? `${normalizedCode}:${unlockedStaff.staff_id}`
      : ''
    if (owner === prevMenuOwnerRef.current) return
    prevMenuOwnerRef.current = owner
    if (unlockedStaff) {
      setCollapsedGroups(
        readStoredMenuCollapsed(
          normalizedCode,
          unlockedStaff.staff_id,
          unlockedStaff.roles,
        ),
      )
    }
  }, [normalizedCode, unlockedStaff])
  const [setupOpen, setSetupOpen] = useState(false)
  const [savedComputerConfig, setSavedComputerConfig] = useState<{
    code: string
    config: ComputerConfig
  } | null>(null)
  const [restoringRoute, setRestoringRoute] = useState(false)
  const targetRestoreSubPathRef = useRef<string | null>(null)
  const [authSubFlow, setAuthSubFlow] = useState<AuthSubFlow>({
    kind: 'default',
  })
  const unlockedStaffRef = useRef(unlockedStaff)
  const restoringRouteRef = useRef(restoringRoute)
  useEffect(() => {
    unlockedStaffRef.current = unlockedStaff
    restoringRouteRef.current = restoringRoute
  }, [unlockedStaff, restoringRoute])

  const [brandState, setBrandState] = useState<{
    code: string
    status: 'loading' | 'ok' | 'not_found' | 'connection_error'
    brand: HospitalBrand | null
  }>(() => {
    const cached = validSyntax ? readCachedHospitalBrand(normalizedCode) : null
    if (cached) {
      applyBrandColour(cached.colour)
      syncManifestLink(normalizedCode)
      syncFaviconLink(cached.icon192 ?? null)
      return { code: normalizedCode, status: 'ok', brand: cached }
    }
    return {
      code: normalizedCode,
      status: validSyntax ? 'loading' : 'not_found',
      brand: null,
    }
  })

  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [updateReady, setUpdateReady] = useState(false)
  const [syncDialogOpen, setSyncDialogOpen] = useState(false)
  const [syncDialogLoaded, setSyncDialogLoaded] = useState(false)
  const [staffDialogOpen, setStaffDialogOpen] = useState(false)
  const [staffDialogLoaded, setStaffDialogLoaded] = useState(false)
  const [unsentForStaff, setUnsentForStaff] = useState(0)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [bellOpen, setBellOpen] = useState(false)
  const [bellLoaded, setBellLoaded] = useState(false)
  const [offlineSinceIso, setOfflineSinceIso] = useState<string | null>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? new Date().toISOString()
      : null,
  )
  const [headerState, setHeaderState] = useState<{
    pathname: string
    value: AppHeaderOverride
  } | null>(null)
  const setHeaderOverride = useCallback(
    (value: AppHeaderOverride | null) => {
      const p = location.pathname
      if (!value) {
        setHeaderState((prev) => (prev && prev.pathname === p ? null : prev))
        return
      }
      setHeaderState({ pathname: p, value })
    },
    [location.pathname],
  )
  const headerOverride =
    headerState?.pathname === location.pathname ? headerState.value : null
  const [retryCount, setRetryCount] = useState(0)
  const prevUnreadRef = useRef(0)
  const wasOfflineRef = useRef(false)
  const offlineSinceMsRef = useRef<number | null>(null)

  const currentLangTop: AppLanguage = i18n.language.startsWith('fr')
    ? 'fr'
    : 'en'
  const [notificationsNsVersion, setNotificationsNsVersion] = useState(() =>
    hasI18nNamespaces(['notifications']) ? 1 : 0,
  )
  useEffect(() => {
    if (notificationsNsVersion > 0) return
    const onAdded = (_lng: string, ns: string) => {
      if (ns === 'notifications' && hasI18nNamespaces(['notifications'])) {
        setNotificationsNsVersion((v) => v + 1)
      }
    }
    i18n.store?.on('added', onAdded)
    return () => {
      i18n.store?.off('added', onAdded)
    }
  }, [i18n, notificationsNsVersion])
  const notificationsReady = Boolean(
    unlockedStaff &&
    (authOverview?.initialDownloadDone || syncSnap.initialDownloadDone),
  )
  const notificationsState = useNotifications(
    normalizedCode,
    clinicRecord,
    notificationsReady && unlockedStaff
      ? { staffId: unlockedStaff.staff_id, roles: unlockedStaff.roles }
      : null,
    authOverview?.computer?.device_kind === 'store_phone',
    {
      t: (key, opts) =>
        t(`notifications:${key}`, { defaultValue: key, ...opts }),
      lang: currentLangTop,
      nsVersion: notificationsNsVersion,
    },
  )

  const headerContextValue = useMemo(
    () => ({
      hasAppHeader: true,
      setHeader: setHeaderOverride,
      openNotifications: () => {
        setBellLoaded(true)
        setBellOpen(true)
      },
      unreadCount: notificationsState.unreadCount,
    }),
    [setHeaderOverride, notificationsState.unreadCount],
  )

  // Offline means that the last contact with the server failed. Until the first
  // contact, the browser is the only one who knows.
  const effectiveOnline = syncSnap.contactTried
    ? syncSnap.online || syncSnap.needsLogin
    : browserOnline
  useEffect(() => {
    if (effectiveOnline) {
      setOfflineSinceIso(null)
    } else {
      setOfflineSinceIso((prev) => prev ?? new Date().toISOString())
      if (offlineSinceMsRef.current === null) {
        offlineSinceMsRef.current = Date.now()
      }
    }
  }, [effectiveOnline])

  // After an outage, one message says how many lines are new. It waits until the bell
  // has counted what the first sync brought, and until no more lines arrive.
  useEffect(() => {
    const count = notificationsState.unreadCount
    if (!effectiveOnline) {
      wasOfflineRef.current = true
      prevUnreadRef.current = count
      return
    }
    if (!wasOfflineRef.current) return
    const countedMs = Date.parse(notificationsState.countedSyncAt ?? '')
    const firstSyncCounted =
      syncSnap.phase === 'idle' && countedMs >= (offlineSinceMsRef.current ?? 0)
    if (!firstSyncCounted) return
    const timerId = window.setTimeout(() => {
      const added = count - prevUnreadRef.current
      wasOfflineRef.current = false
      offlineSinceMsRef.current = null
      if (added <= 0) return
      appFeedback.showToast({
        tone: 'info',
        message: t('shell.newNotificationsToast', { count: added }),
        actionLabel: t('shell.openNotifications'),
        onAction: () => {
          setBellLoaded(true)
          setBellOpen(true)
        },
      })
    }, NEW_LINES_SETTLE_MS)
    return () => window.clearTimeout(timerId)
  }, [
    effectiveOnline,
    notificationsState.unreadCount,
    notificationsState.countedSyncAt,
    syncSnap.phase,
    t,
  ])

  const routeLeaveGuardRef = useRef<(() => Promise<boolean> | boolean) | null>(
    null,
  )
  const registerRouteLeaveGuard = useCallback(
    (fn: (() => Promise<boolean> | boolean) | null) => {
      routeLeaveGuardRef.current = fn
    },
    [],
  )

  const lockNow = useCallback(() => {
    appFeedback.clear()
    setBellOpen(false)
    setStaffDialogOpen(false)
    setMobileMenuOpen(false)
    setSyncDialogOpen(false)
    setSetupOpen(false)
    setRestoringRoute(false)
    setUnlockedStaff(null)
    setAuthSubFlow({ kind: 'default' })
    if (validSyntax) {
      void navigate(hospitalPath(normalizedCode), { replace: true })
    }
  }, [validSyntax, normalizedCode, navigate])
  const lockNowRef = useRef(lockNow)
  useEffect(() => {
    lockNowRef.current = lockNow
  }, [lockNow])

  const activeComputer =
    authOverview?.computer ??
    (savedComputerConfig?.code === normalizedCode
      ? savedComputerConfig.config
      : null)

  const activeStaffIdVal = unlockedStaff?.staff_id
  const activeStaffNameVal = unlockedStaff?.full_name
  const activeStaffUsernameVal = unlockedStaff?.username
  const activeStaffRolesVal = unlockedStaff?.roles
  const activeDeviceIdVal = activeComputer?.device_id || undefined
  const outletContext = useMemo(
    () =>
      activeStaffIdVal &&
      activeStaffNameVal !== undefined &&
      activeStaffUsernameVal !== undefined &&
      activeStaffRolesVal
        ? {
            activeStaffId: activeStaffIdVal,
            activeStaffName: activeStaffNameVal,
            activeStaffUsername: activeStaffUsernameVal,
            activeDeviceId: activeDeviceIdVal,
            activeStaffRoles: activeStaffRolesVal,
            registerLeaveGuard: registerRouteLeaveGuard,
          }
        : undefined,
    [
      activeStaffIdVal,
      activeStaffNameVal,
      activeStaffUsernameVal,
      activeDeviceIdVal,
      activeStaffRolesVal,
      registerRouteLeaveGuard,
    ],
  )

  useEffect(() => {
    onUnlockedRolesChange?.(unlockedStaff?.roles)
  }, [unlockedStaff, onUnlockedRolesChange])

  useEffect(() => {
    if (!clinicRecord) {
      onClinicModulesChange?.(null)
      return
    }
    const resolved = resolveHospitalSettings(clinicRecord)
    const prevCached = readCachedHospitalBrand(resolved.code)
    writeCachedHospitalBrand({
      code: resolved.code,
      name: resolved.name,
      shortName: resolved.shortName,
      colour: resolved.colour,
      logo: resolved.logo ?? undefined,
      icon192: prevCached?.icon192,
    })
    onClinicModulesChange?.({
      modules: resolved.modules,
      isSample: Boolean(clinicRecord.is_sample),
    })
  }, [clinicRecord, onClinicModulesChange])

  useEffect(() => {
    initInstallPromptCapture()
    void requestPersistentStorage()
    const onOnline = () => setBrowserOnline(true)
    const onOffline = () => setBrowserOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    const unsubscribeUpdate = subscribePwaUpdate(setUpdateReady)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      unsubscribeUpdate()
    }
  }, [])

  // Keep one SyncEngine for the open hospital address regardless of lock/unlock cycles
  useEffect(() => {
    if (
      !validSyntax ||
      initialUnlockedStaff ||
      !unlockedStaff ||
      authOverview?.computer ||
      !resolvedHospital?.id
    ) {
      return
    }
    void import('@/sync/devicesAdmin')
      .then((m) =>
        m.refreshDevicesFromServer(
          normalizedCode,
          resolvedHospital.id,
          unlockedStaff.staff_id,
        ),
      )
      .catch(() => undefined)
  }, [
    validSyntax,
    initialUnlockedStaff,
    unlockedStaff,
    authOverview?.computer,
    resolvedHospital?.id,
    normalizedCode,
  ])

  useEffect(() => {
    if (!validSyntax || initialUnlockedStaff) return
    const engine = getHospitalSyncEngine(normalizedCode, {
      onStaffDeactivated: async (deactivatedIds) => {
        await syncDeactivatedStaffFromDb(normalizedCode)
        const current = unlockedStaffRef.current
        if (current && deactivatedIds.includes(current.staff_id)) {
          lockNowRef.current()
        }
      },
    })
    engine.start()
    return () => {
      disposeHospitalSyncEngine(normalizedCode)
    }
  }, [normalizedCode, validSyntax, initialUnlockedStaff])

  const scannerControllerRef = useRef<ReturnType<
    typeof createBarcodeScannerListener
  > | null>(null)
  const tScannerRef = useRef(t)
  useEffect(() => {
    tScannerRef.current = t
  }, [t])

  useEffect(() => {
    const controller = createBarcodeScannerListener({
      onScan: (ev) => {
        if (!ev.ok) {
          appFeedback.showScan({
            kind: 'warn',
            title: tScannerRef.current('common:scanner.notProductBarcode'),
            playSound: true,
          })
          return
        }
        appFeedback.showScan({
          kind: 'warn',
          title: tScannerRef.current('common:scanner.anywhereElse'),
          playSound: true,
        })
      },
    })
    scannerControllerRef.current = controller
    controller.attach(window)
    return () => {
      controller.detach()
      scannerControllerRef.current = null
    }
  }, [])

  const isScannerActive = Boolean(
    unlockedStaff &&
    activeComputer &&
    (authOverview?.initialDownloadDone || syncSnap.initialDownloadDone) &&
    authSubFlow.kind === 'default' &&
    !setupOpen,
  )
  useEffect(() => {
    scannerControllerRef.current?.setActive(isScannerActive)
  }, [isScannerActive])

  useEffect(() => {
    if (
      !validSyntax ||
      initialUnlockedStaff ||
      !unlockedStaff ||
      authOverview?.computer ||
      !resolvedHospital?.id
    ) {
      return
    }
    void import('@/sync/devicesAdmin')
      .then((m) =>
        m.refreshDevicesFromServer(
          normalizedCode,
          resolvedHospital.id,
          unlockedStaff.staff_id,
        ),
      )
      .catch(() => undefined)
  }, [
    validSyntax,
    initialUnlockedStaff,
    unlockedStaff,
    authOverview?.computer,
    resolvedHospital?.id,
    normalizedCode,
  ])

  useEffect(() => {
    if (!validSyntax || initialUnlockedStaff) return
    const engine = getHospitalSyncEngine(normalizedCode)
    const activeId =
      unlockedStaff?.staff_id ?? authOverview?.knownPeople[0]?.staff_id ?? null
    engine.setActiveStaffId(activeId)
    if (resolvedHospital?.id) {
      engine.setClinicId(resolvedHospital.id)
    }
  }, [
    normalizedCode,
    validSyntax,
    initialUnlockedStaff,
    unlockedStaff?.staff_id,
    authOverview?.knownPeople,
    resolvedHospital?.id,
  ])

  // Adaptive background polling for waiting mobile money requests on any cashier computer.
  useEffect(() => {
    if (
      !validSyntax ||
      initialUnlockedStaff ||
      !unlockedStaff ||
      !resolvedHospital?.id ||
      !unlockedStaff.roles.includes('cashier') ||
      (clinicRecord?.payment_request_methods?.length ?? 0) === 0
    ) {
      return
    }
    return startWaitingRequestsPoller({
      hospitalCode: normalizedCode,
      clinicId: resolvedHospital.id,
      staffId: unlockedStaff.staff_id,
    })
  }, [
    validSyntax,
    initialUnlockedStaff,
    unlockedStaff,
    resolvedHospital?.id,
    normalizedCode,
    clinicRecord?.payment_request_methods,
  ])

  // Point 3: Lock this window immediately if the signed-in person is deactivated
  // or removed from local_staff_auth in another window's sync.
  useEffect(() => {
    if (!unlockedStaff || initialUnlockedStaff || !authOverview) return
    const isInactive = authOverview.inactiveStaffIds.includes(
      unlockedStaff.staff_id,
    )
    const isStillKnown = authOverview.knownPeople.some(
      (p) => p.staff_id === unlockedStaff.staff_id,
    )
    if (isInactive || !isStillKnown) {
      queueMicrotask(() => {
        lockNowRef.current()
      })
    }
  }, [unlockedStaff, initialUnlockedStaff, authOverview, lockNow])

  // Point 2: Once open and truly idle (no active typing, pointer activity, or save),
  // load remaining lazy pages, dialogs, and Set aside validator sequentially in the background
  // so offline use or SW updates never blank the app without contending with unlock/save.
  useEffect(() => {
    if (!validSyntax || initialUnlockedStaff || import.meta.env.VITEST) return
    let cancelled = false
    let settleTimerId: number | null = null
    let idleTimerId: number | null = null
    let idleHandleId: number | null = null
    let lastInteractionAt = Date.now()
    const IDLE_QUIET_MS = 2500

    const startSequentialPreload = () => {
      if (cancelled) return
      void runPreload()
    }

    const scheduleAfterQuiet = () => {
      if (settleTimerId !== null) window.clearTimeout(settleTimerId)
      const waitMs = Math.max(
        100,
        IDLE_QUIET_MS - (Date.now() - lastInteractionAt),
      )
      settleTimerId = window.setTimeout(() => {
        settleTimerId = null
        if (cancelled) return
        if (
          Date.now() - lastInteractionAt < IDLE_QUIET_MS ||
          isLocalSaveActive()
        ) {
          scheduleAfterQuiet()
          return
        }
        startSequentialPreload()
      }, waitMs)
    }

    const markInteraction = () => {
      lastInteractionAt = Date.now()
      if (!preloadStarted) {
        scheduleAfterQuiet()
      }
    }

    let preloadStarted = false
    const events = ['pointerdown', 'keydown', 'input'] as const
    for (const ev of events) {
      window.addEventListener(ev, markInteraction, { passive: true })
    }

    const waitIdleStep = () =>
      new Promise<boolean>((resolve) => {
        if (cancelled) {
          resolve(false)
          return
        }
        if (typeof window.requestIdleCallback === 'function') {
          idleHandleId = window.requestIdleCallback(
            () => {
              idleHandleId = null
              resolve(!cancelled)
            },
            { timeout: 1500 },
          )
        } else {
          idleTimerId = window.setTimeout(() => {
            idleTimerId = null
            resolve(!cancelled)
          }, 80)
        }
      })

    const shouldPause = () =>
      isLocalSaveActive() || Date.now() - lastInteractionAt < IDLE_QUIET_MS

    const runPreload = async () => {
      preloadStarted = true
      const shellHandles = [
        connectionDialogHandle,
        personMenuHandle,
        choosePinHandle,
        setPasswordHandle,
        computerSetupHandle,
        firstDownloadHandle,
      ]
      for (const handle of shellHandles) {
        if (!(await waitIdleStep())) return
        while (shouldPause()) {
          const waitLeft = Math.max(
            200,
            IDLE_QUIET_MS - (Date.now() - lastInteractionAt),
          )
          await new Promise((r) => setTimeout(r, waitLeft))
          if (cancelled) return
        }
        await handle.preload().catch(() => undefined)
      }
      await preloadAllRouteModulesSequentially(shouldPause, waitIdleStep)
    }

    scheduleAfterQuiet()

    return () => {
      cancelled = true
      for (const ev of events) {
        window.removeEventListener(ev, markInteraction)
      }
      if (settleTimerId !== null) window.clearTimeout(settleTimerId)
      if (idleTimerId !== null) window.clearTimeout(idleTimerId)
      if (
        idleHandleId !== null &&
        typeof window.cancelIdleCallback === 'function'
      ) {
        window.cancelIdleCallback(idleHandleId)
      }
    }
  }, [normalizedCode, validSyntax, initialUnlockedStaff])

  // 10-minute inactivity auto-lock while unlocked
  useEffect(() => {
    if (!unlockedStaff || initialUnlockedStaff) return
    let timerId = window.setTimeout(lockNow, INACTIVITY_LOCK_MS)

    const resetTimer = () => {
      window.clearTimeout(timerId)
      timerId = window.setTimeout(lockNow, INACTIVITY_LOCK_MS)
    }

    const events = [
      'pointerdown',
      'keydown',
      'input',
      'scroll',
      'mpg-activity',
    ] as const
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true })
    }
    return () => {
      window.clearTimeout(timerId)
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer)
      }
    }
  }, [unlockedStaff, initialUnlockedStaff, lockNow])

  // Release restoringRoute once React Router's startTransition actually lands on the target path
  useEffect(() => {
    if (!restoringRoute || !targetRestoreSubPathRef.current) return
    const prefix = hospitalPath(normalizedCode)
    const currentSubPath = location.pathname.startsWith(prefix)
      ? location.pathname.slice(prefix.length).replace(/^\/+/, '')
      : ''
    if (currentSubPath === targetRestoreSubPathRef.current) {
      targetRestoreSubPathRef.current = null
      setRestoringRoute(false)
    }
  }, [restoringRoute, location.pathname, normalizedCode])

  // Persist current person's last visited route so PIN unlock restores their screen
  useEffect(() => {
    if (!unlockedStaff || initialUnlockedStaff || restoringRoute) return
    const prefix = hospitalPath(normalizedCode)
    if (!location.pathname.startsWith(prefix)) return
    const subPath = location.pathname.slice(prefix.length).replace(/^\/+/, '')
    if (subPath) {
      void savePersonDraft(
        normalizedCode,
        unlockedStaff.staff_id,
        '__route__',
        { path: subPath },
      )
    }
  }, [
    normalizedCode,
    location.pathname,
    unlockedStaff,
    initialUnlockedStaff,
    restoringRoute,
  ])

  useEffect(() => {
    if (!resolvedHospital) return
    applyBrandColour(resolvedHospital.colour)
    document.title = resolvedHospital.shortName
  }, [resolvedHospital])

  useEffect(() => {
    if (!validSyntax) {
      syncManifestLink(null)
      syncFaviconLink(null)
      applyBrandColour(null)
      return
    }

    let cancelled = false
    syncManifestLink(normalizedCode)
    void loadHospitalBrand(normalizedCode).then((result) => {
      if (cancelled) return
      if (result.status === 'ok') {
        applyBrandColour(result.brand.colour)
        syncManifestLink(normalizedCode)
        syncFaviconLink(result.brand.icon192 ?? null)
        document.title = result.brand.shortName
        setBrandState({
          code: normalizedCode,
          status: 'ok',
          brand: result.brand,
        })
      } else {
        syncManifestLink(null)
        syncFaviconLink(null)
        applyBrandColour(null)
        setBrandState({
          code: normalizedCode,
          status: result.status,
          brand: null,
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, validSyntax, retryCount])

  useEffect(() => {
    if (!staffDialogOpen || !unlockedStaff) return
    void countUnsentOpsForStaff(normalizedCode, unlockedStaff.staff_id).then(
      setUnsentForStaff,
    )
  }, [staffDialogOpen, normalizedCode, unlockedStaff])

  if (!validSyntax || brandState.status === 'not_found') {
    return <HospitalCodePage invalidAddress />
  }

  if (brandState.status === 'connection_error' && !resolvedHospital) {
    return (
      <CenteredCard width="login" title={BRAND.productName}>
        {updateReady ? (
          <Notice
            tone="info"
            title={t('common:shell.updateReady')}
            action={
              <Button
                type="button"
                variant="main"
                size="sm"
                onClick={() => {
                  void applyPwaUpdate()
                }}
              >
                {t('common:shell.updateNow')}
              </Button>
            }
          />
        ) : null}
        <ErrorState
          title={t('auth:connectionErrorTitle')}
          body={t('auth:offlineCodeError')}
          action={
            <Button
              type="button"
              variant="main"
              onClick={() => setRetryCount((prev) => prev + 1)}
            >
              {t('common:actions.tryAgain')}
            </Button>
          }
        />
      </CenteredCard>
    )
  }

  const brand: HospitalBrand = resolvedHospital
    ? {
        code: resolvedHospital.code,
        name: resolvedHospital.name,
        shortName: resolvedHospital.shortName,
        colour: resolvedHospital.colour,
        logo: resolvedHospital.logo ?? undefined,
      }
    : (brandState.brand ?? {
        code: normalizedCode,
        name: normalizedCode,
        shortName: normalizedCode,
        colour: 'teal',
      })

  const effectiveModules =
    modules ??
    resolvedHospital?.modules ??
    moduleListToSettings([
      'cashier',
      'patients',
      'pharmacy',
      'inventory',
      'reports',
      'settings',
    ])

  const knownPeople = authOverview?.knownPeople ?? []

  const resolveStartTargetPath = (
    person: LocalStaffAuthRecord,
    draftPath: string | null | undefined,
    departmentOverride?: ComputerDepartment | null,
  ): { currentSubPath: string; targetPath: string } => {
    const allowedMenu = getEnabledMenuItems(
      effectiveModules,
      person.roles,
      Boolean(clinicRecord?.is_sample),
    )
    const prefix = hospitalPath(normalizedCode)
    const currentSubPath = location.pathname.startsWith(prefix)
      ? location.pathname.slice(prefix.length).replace(/^\/+/, '')
      : ''
    const hasValidCurrentRoute = Boolean(
      currentSubPath &&
      isSubPathAllowedForMenu(currentSubPath, allowedMenu, person.roles),
    )

    let targetPath: string
    if (
      draftPath &&
      !hasValidCurrentRoute &&
      isSubPathAllowedForMenu(draftPath, allowedMenu, person.roles)
    ) {
      targetPath = draftPath
    } else if (hasValidCurrentRoute) {
      targetPath = currentSubPath
    } else {
      const compDept =
        departmentOverride ?? authOverview?.computer?.department ?? null
      targetPath = resolveLandingSubPath(compDept, allowedMenu)
    }

    return { currentSubPath, targetPath }
  }

  const navigatePersonToStart = async (
    person: LocalStaffAuthRecord,
    departmentOverride?: ComputerDepartment | null,
  ) => {
    let navigating = false
    try {
      const draft = await readPersonDraft(
        normalizedCode,
        person.staff_id,
        '__route__',
      )
      const draftPath =
        typeof draft?.data?.path === 'string' ? draft.data.path : null
      const { currentSubPath, targetPath } = resolveStartTargetPath(
        person,
        draftPath,
        departmentOverride,
      )
      await preloadMenuRoute(targetPath)
      if (currentSubPath !== targetPath) {
        navigating = true
        targetRestoreSubPathRef.current = targetPath
        void navigate(hospitalPath(normalizedCode, targetPath), {
          replace: true,
        })
      }
    } finally {
      if (!navigating) {
        targetRestoreSubPathRef.current = null
        setRestoringRoute(false)
      }
    }
  }

  const enterAsPerson = (
    person: LocalStaffAuthRecord,
    preloadedDraftPath?: string | null,
  ) => {
    if (!activeComputer) {
      onUnlockedRolesChange?.(person.roles)
      setSetupOpen(true)
      setUnlockedStaff(person)
      setAuthSubFlow({ kind: 'default' })
      void navigatePersonToStart(person)
      return
    }
    if (preloadedDraftPath !== undefined) {
      const { currentSubPath, targetPath } = resolveStartTargetPath(
        person,
        preloadedDraftPath,
      )
      void preloadMenuRoute(targetPath).finally(() => {
        onUnlockedRolesChange?.(person.roles)
        if (currentSubPath !== targetPath) {
          // Hold <Outlet /> for the single React Router transition frame so
          // HospitalRedirect at /h/<code>/ does not fire and overwrite the draft route
          targetRestoreSubPathRef.current = targetPath
          setRestoringRoute(true)
          void navigate(hospitalPath(normalizedCode, targetPath), {
            replace: true,
          })
        } else {
          targetRestoreSubPathRef.current = null
          setRestoringRoute(false)
        }
        setUnlockedStaff(person)
        setAuthSubFlow({ kind: 'default' })
      })
      return
    }
    onUnlockedRolesChange?.(person.roles)
    setRestoringRoute(true)
    setUnlockedStaff(person)
    setAuthSubFlow({ kind: 'default' })
    void navigatePersonToStart(person)
  }

  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const testDataLabel = clinicRecord?.is_sample
    ? t('shell.testDataLabel')
    : undefined

  const renderTopStripWrapper = (
    content: React.ReactNode,
    boundaryKey = 'auth',
  ) => (
    <div className="relative flex min-h-screen flex-col bg-side text-ink">
      {testDataLabel || updateReady ? (
        <div className="fixed top-3 right-3 z-20 flex items-center gap-2">
          {testDataLabel ? (
            <span className="inline-flex shrink-0 items-center rounded-sm bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-ink">
              {testDataLabel}
            </span>
          ) : null}
          {updateReady ? (
            <Button
              type="button"
              variant="main"
              size="sm"
              onClick={() => {
                void applyPwaUpdate()
              }}
            >
              {t('shell.updateNow')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <PanelErrorBoundary
        resetKey={`${normalizedCode}:${boundaryKey}`}
        centered
        title={t('common:shell.panelErrorTitle')}
        body={t('common:shell.panelErrorBody')}
        retryLabel={t('common:actions.tryAgain')}
        onErrorCapture={(errorCode) => {
          void recordLocalAppError({
            hospitalCode: normalizedCode,
            deviceNumber: authOverview?.computer?.device_number ?? null,
            screen: location.pathname,
            errorCode,
          })
        }}
      >
        {content}
      </PanelErrorBoundary>
    </div>
  )

  const triggerPostLoginSync = (staffId: string) => {
    const engine = getHospitalSyncEngine(normalizedCode)
    engine.setActiveStaffId(staffId)
    void engine.triggerSyncNow()
  }

  const renderLoginPage = () => (
    <LoginPage
      hospitalCode={normalizedCode}
      brand={brand}
      initialUsername={
        authSubFlow.kind === 'login' ? authSubFlow.prefillUsername : ''
      }
      hasKnownPeople={knownPeople.length > 0}
      backLabel={unlockedStaff ? t('common:actions.cancel') : undefined}
      onBackToNames={() => setAuthSubFlow({ kind: 'default' })}
      onMustChangePassword={(info) =>
        setAuthSubFlow({
          kind: 'set_password',
          username: info.username,
          oldPassword: info.oldPassword,
          tempAccessToken: info.tempAccessToken,
          isForcedFirstLogin: true,
        })
      }
      onAuthenticated={(res) => {
        triggerPostLoginSync(res.staff.id)
        if (res.hasPin && res.staff.id === unlockedStaff?.staff_id) {
          setAuthSubFlow({ kind: 'default' })
        } else if (!res.hasPin) {
          setAuthSubFlow({ kind: 'choose_pin', staffId: res.staff.id })
        } else {
          const person: LocalStaffAuthRecord = {
            staff_id: res.staff.id,
            user_id: res.staff.user_id,
            username: res.staff.username,
            full_name: res.staff.full_name,
            roles: res.staff.roles,
            pin_salt: '',
            pin_hash: '',
            failed_pin_attempts: 0,
            pin_lockout_until: null,
            last_unlocked_at: new Date().toISOString(),
            last_password_auth_at: new Date().toISOString(),
            session_expired: false,
            session_storage_key: '',
          }
          enterAsPerson(person)
        }
      }}
    />
  )

  if (!unlockedStaff) {
    if (authOverview === undefined) {
      return renderTopStripWrapper(null)
    }

    if (authSubFlow.kind === 'set_password') {
      return renderTopStripWrapper(
        <Suspense fallback={null}>
          <LazySetPasswordPage
            hospitalCode={normalizedCode}
            username={authSubFlow.username}
            initialOldPassword={authSubFlow.oldPassword}
            tempAccessToken={authSubFlow.tempAccessToken}
            staffId={authSubFlow.staffId}
            isForcedFirstLogin={authSubFlow.isForcedFirstLogin}
            onBack={
              authSubFlow.isForcedFirstLogin
                ? undefined
                : () => setAuthSubFlow({ kind: 'default' })
            }
            onComplete={(res) => {
              triggerPostLoginSync(res.staff.id)
              if (!res.hasPin) {
                setAuthSubFlow({ kind: 'choose_pin', staffId: res.staff.id })
              } else {
                const person: LocalStaffAuthRecord = {
                  staff_id: res.staff.id,
                  user_id: res.staff.user_id,
                  username: res.staff.username,
                  full_name: res.staff.full_name,
                  roles: res.staff.roles,
                  pin_salt: '',
                  pin_hash: '',
                  failed_pin_attempts: 0,
                  pin_lockout_until: null,
                  last_unlocked_at: new Date().toISOString(),
                  last_password_auth_at: new Date().toISOString(),
                  session_expired: false,
                  session_storage_key: '',
                }
                enterAsPerson(person)
              }
            }}
          />
        </Suspense>,
        `set_password:${authSubFlow.username}`,
      )
    }

    if (authSubFlow.kind === 'choose_pin') {
      const targetStaffId = authSubFlow.staffId
      return renderTopStripWrapper(
        <Suspense fallback={null}>
          <LazyChoosePinPage
            hospitalCode={normalizedCode}
            staffId={targetStaffId}
            onCancel={
              authSubFlow.fromMenu
                ? () => setAuthSubFlow({ kind: 'default' })
                : undefined
            }
            onSaved={() => {
              triggerPostLoginSync(targetStaffId)
              const person = knownPeople.find(
                (p) => p.staff_id === targetStaffId,
              )
              if (person) {
                enterAsPerson(person)
              } else {
                setAuthSubFlow({ kind: 'default' })
              }
            }}
          />
        </Suspense>,
        `choose_pin:${targetStaffId}`,
      )
    }

    if (authSubFlow.kind === 'login' || knownPeople.length === 0) {
      return renderTopStripWrapper(renderLoginPage(), 'login')
    }

    return renderTopStripWrapper(
      <LockScreen
        hospitalCode={normalizedCode}
        brand={brand}
        people={knownPeople}
        online={effectiveOnline}
        onPersonSelected={(person) => {
          // Load only public screen code while the person enters their PIN.
          // Unlock still verifies the PIN and current staff permissions.
          void readPersonDraft(normalizedCode, person.staff_id, '__route__')
            .then((draft) => {
              const savedPath =
                typeof draft?.data?.path === 'string' ? draft.data.path : null
              const { targetPath } = resolveStartTargetPath(person, savedPath)
              return preloadMenuRoute(targetPath)
            })
            .catch(() => undefined)
        }}
        onUnlocked={(person, savedRoutePath) =>
          enterAsPerson(person, savedRoutePath)
        }
        onSomeoneElse={(prefillUsername) =>
          setAuthSubFlow({ kind: 'login', prefillUsername })
        }
      />,
      'lock',
    )
  }

  // Voluntary Change Password / Change PIN triggered while already unlocked
  if (authSubFlow.kind === 'set_password') {
    return renderTopStripWrapper(
      <Suspense fallback={null}>
        <LazySetPasswordPage
          hospitalCode={normalizedCode}
          username={authSubFlow.username}
          staffId={authSubFlow.staffId}
          isForcedFirstLogin={false}
          onBack={() => setAuthSubFlow({ kind: 'default' })}
          onComplete={() => {
            if (authSubFlow.staffId) {
              triggerPostLoginSync(authSubFlow.staffId)
            }
            setAuthSubFlow({ kind: 'default' })
          }}
        />
      </Suspense>,
      'set_password_voluntary',
    )
  }

  if (authSubFlow.kind === 'choose_pin') {
    return renderTopStripWrapper(
      <Suspense fallback={null}>
        <LazyChoosePinPage
          hospitalCode={normalizedCode}
          staffId={authSubFlow.staffId}
          onCancel={() => setAuthSubFlow({ kind: 'default' })}
          onSaved={() => setAuthSubFlow({ kind: 'default' })}
        />
      </Suspense>,
      'choose_pin_voluntary',
    )
  }

  if (!initialUnlockedStaff) {
    if (authOverview === undefined) {
      return renderTopStripWrapper(null)
    }

    if (setupOpen || !activeComputer) {
      return renderTopStripWrapper(
        <Suspense fallback={null}>
          <LazyComputerSetupPage
            hospitalCode={normalizedCode}
            brand={brand}
            staffRoles={unlockedStaff.roles}
            hasPharmacy={effectiveModules.pharmacy}
            existingDevices={authOverview.existingDevices}
            onSaveComputer={async ({
              label,
              department,
              deviceKind,
              existingConfig,
            }: {
              label: string
              department: ComputerDepartment
              deviceKind?: 'computer' | 'store_phone'
              existingConfig?: ComputerConfig | null
            }) =>
              registerComputerAndReserveNumbers({
                hospitalCode: normalizedCode,
                staffId: unlockedStaff.staff_id,
                clinicId: resolvedHospital?.id ?? '',
                label,
                department,
                deviceKind,
                existingDeviceId: existingConfig?.device_id,
                existingDeviceNumber: existingConfig?.device_number,
              })
            }
            onFinished={(savedConfig) => {
              setSavedComputerConfig({
                code: normalizedCode,
                config: savedConfig,
              })
              setSetupOpen(false)
              void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
              void navigatePersonToStart(unlockedStaff, savedConfig.department)
            }}
          />
        </Suspense>,
        'computer_setup',
      )
    }

    if (!authOverview.initialDownloadDone && !syncSnap.initialDownloadDone) {
      return renderTopStripWrapper(
        <Suspense fallback={null}>
          <LazyFirstDownloadPage
            hospitalCode={normalizedCode}
            brand={brand}
            onRetry={() => {
              void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
            }}
          />
        </Suspense>,
        'first_download',
      )
    }
  }

  // Logging in again lies over the open page, so nothing typed there is lost.
  const loginAgainOpen = authSubFlow.kind === 'login'
  // On a workspace page the notice lines up with the card below it.
  const noticeClass = headerOverride?.flush ? 'mx-5 mt-5 max-w-none' : undefined
  const openLoginAgain = () =>
    setAuthSubFlow({ kind: 'login', prefillUsername: unlockedStaff.username })

  const isStorePhone = activeComputer?.device_kind === 'store_phone'
  const rawEnabledModules = getEnabledMenuItems(
    effectiveModules,
    unlockedStaff.roles,
    Boolean(clinicRecord?.is_sample),
  )
  const enabledModules = isStorePhone
    ? rawEnabledModules.filter((m) => m.module === 'inventory')
    : rawEnabledModules
  const deviceLabel = activeComputer?.label ?? t('shell.computerNameSample')
  const deviceId = activeComputer?.device_id ?? ''
  const clinicId = resolvedHospital?.id ?? ''

  const isUnlockedAdmin = unlockedStaff.roles.includes('admin')
  const attentionCount =
    syncSnap.problemCount + (isUnlockedAdmin ? syncSnap.deactivatedOpsCount : 0)

  const isSending = syncSnap.phase === 'sending' && syncSnap.waitingCount > 0

  const formattedLastSync = syncSnap.lastSyncAt
    ? formatTime(syncSnap.lastSyncAt, currentLang, clinicRecord?.time_zone)
    : t('shell.connectionNever')

  const activeStaffRoles = unlockedStaff?.roles ?? []
  const _hasReceiverRole = canReceiveCashForClinic(
    activeStaffRoles,
    clinicRecord?.cash_handover_receiver ?? 'both',
  )
  void _hasReceiverRole

  const menuConnectionOk =
    attentionCount === 0 && !syncSnap.needsLogin && effectiveOnline
  const menuConnectionLabel =
    attentionCount > 0
      ? t('shell.statusProblem', { count: attentionCount })
      : syncSnap.needsLogin
        ? t('shell.statusLoginNeeded')
        : isSending
          ? t('shell.statusSending', { count: syncSnap.waitingCount })
          : syncSnap.online
            ? t('shell.menuOnline')
            : effectiveOnline
              ? t('shell.menuConnecting')
              : t('shell.menuOffline')
  const menuConnectionSubLabel =
    syncSnap.waitingCount > 0
      ? t('shell.statusOfflineWaiting', { count: syncSnap.waitingCount })
      : syncSnap.online && attentionCount === 0
        ? t('shell.menuOnlineLastSync', { time: formattedLastSync })
        : undefined

  const personRoleSummary = activeStaffRoles
    .map((r) => t(`auth:roles.${r}`, { defaultValue: r }))
    .join(', ')
  const personDetail = [personRoleSummary, deviceLabel]
    .filter(Boolean)
    .join(' · ')
  const personInitials = deriveHospitalInitials(unlockedStaff.full_name)

  const handleMenuNavigate = (to: string) => {
    const guard = routeLeaveGuardRef.current
    if (guard) {
      void Promise.resolve(guard()).then((allowed) => {
        if (allowed) {
          setMobileMenuOpen(false)
          void navigate(to)
        }
      })
      return
    }
    setMobileMenuOpen(false)
    void navigate(to)
  }

  const isOfficeUser = hasOfficeRole(activeStaffRoles)
  const handleToggleMenuGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] }
      if (unlockedStaff) {
        writeStoredMenuCollapsed(normalizedCode, unlockedStaff.staff_id, next)
      }
      return next
    })
  }

  const frontlineMenuEntries: SideMenuEntry[] = enabledModules
    .filter((mod) => {
      if (!isOfficeUser) return true
      // For office users, Reports and Settings expand into grouped items below.
      return mod.id !== 'reports' && mod.id !== 'settings'
    })
    .map((mod) => {
      const Icon = mod.Icon
      const to = hospitalPath(normalizedCode, mod.path)
      const cleanLoc = location.pathname.replace(/\/+$/, '')
      const cleanTo = to.replace(/\/+$/, '')
      const active = mod.hasNestedRoutes
        ? cleanLoc === cleanTo || cleanLoc.startsWith(`${cleanTo}/`)
        : cleanLoc === cleanTo
      const label =
        mod.id === 'close-day' &&
        activeStaffRoles.includes('pharmacist') &&
        !activeStaffRoles.includes('cashier')
          ? t('common:menu.endShift')
          : t(mod.labelKey)
      return {
        kind: 'item' as const,
        item: {
          id: mod.id,
          label,
          icon: <Icon />,
          badge:
            mod.id === 'cashier'
              ? waitingBillsBadge
              : mod.id === 'pharmacy'
                ? waitingDrugsBadge
                : undefined,
          active,
          href: to,
          onSelect: () => handleMenuNavigate(to),
        },
      }
    })

  const officeMenuEntries: SideMenuEntry[] = isOfficeUser
    ? buildOfficeMenuEntries({
        roles: activeStaffRoles,
        hasPharmacy: effectiveModules.pharmacy,
        cashHandoverEnabled: clinicRecord?.cash_handover_enabled !== false,
        cashHandoverReceiver:
          clinicRecord?.cash_handover_receiver ?? 'accountant',
        hasActiveAccountant: activeReceiverRoles?.hasAccountant ?? false,
        hasActiveTreasurer: activeReceiverRoles?.hasTreasurer ?? false,
        waitingCashCount: waitingCashBadge,
        openIssuesCount: openIssuesBadge,
        collapsedGroups,
        onToggleGroup: handleToggleMenuGroup,
        currentPath: location.pathname,
        toHref: (sub) => hospitalPath(normalizedCode, sub),
        onNavigate: (sub) =>
          handleMenuNavigate(hospitalPath(normalizedCode, sub)),
        t,
      })
    : []

  const menuEntries: SideMenuEntry[] = [
    ...frontlineMenuEntries,
    ...officeMenuEntries,
  ]

  const activeModule = enabledModules.find((mod) => {
    const to = hospitalPath(normalizedCode, mod.path).replace(/\/+$/, '')
    const cleanLoc = location.pathname.replace(/\/+$/, '')
    return mod.hasNestedRoutes
      ? cleanLoc === to || cleanLoc.startsWith(`${to}/`)
      : cleanLoc === to
  })
  const fallbackHeaderTitle = activeModule
    ? activeModule.id === 'close-day' &&
      activeStaffRoles.includes('pharmacist') &&
      !activeStaffRoles.includes('cashier')
      ? t('common:menu.endShift')
      : t(activeModule.labelKey)
    : brand.shortName

  const offlineLabel =
    !effectiveOnline && offlineSinceIso
      ? t('shell.offlineSince', {
          time: formatTime(
            offlineSinceIso,
            currentLang,
            clinicRecord?.time_zone,
          ),
        })
      : undefined

  return (
    <AppHeaderContext.Provider value={headerContextValue}>
      {loginAgainOpen ? (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          {renderTopStripWrapper(renderLoginPage(), 'login_again')}
        </div>
      ) : null}
      <div
        className="flex h-screen overflow-hidden bg-page text-ink"
        inert={loginAgainOpen}
      >
        {/* Desktop & tablet landscape dark side menu */}
        <div
          data-slot="side-menu-desktop"
          className="hidden h-full shrink-0 md:flex"
        >
          <SideMenu
            brand={
              <HospitalMark
                shortName={brand.shortName}
                fullName={brand.name}
                logoUrl={brand.logo}
                variant="side"
              />
            }
            entries={menuEntries}
            ariaLabel={t('menu.navigationLabel')}
            connectionLabel={menuConnectionLabel}
            connectionSubLabel={menuConnectionSubLabel}
            connectionOk={menuConnectionOk}
            onConnectionClick={() => {
              setSyncDialogLoaded(true)
              setSyncDialogOpen(true)
            }}
            personInitials={personInitials}
            personName={unlockedStaff.full_name}
            personDetail={personDetail}
            onPersonClick={() => {
              setStaffDialogLoaded(true)
              setStaffDialogOpen(true)
            }}
            signOutLabel={t('shell.lock')}
            onSignOut={lockNow}
          />
        </div>

        {/* Main area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <PageHeader
            title={headerOverride?.title ?? fallbackHeaderTitle}
            detail={headerOverride?.detail}
            testDataLabel={testDataLabel}
            offlineLabel={
              syncSnap.needsLogin ? t('shell.loginNeededHeader') : offlineLabel
            }
            onOpenMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
            openMobileMenuLabel={
              mobileMenuOpen ? t('menu.closeMenu') : t('menu.openMenu')
            }
            actions={
              <>
                {syncSnap.needsLogin ? (
                  <Button
                    type="button"
                    variant="main"
                    size="sm"
                    onClick={openLoginAgain}
                  >
                    {t('shell.logInAgain')}
                  </Button>
                ) : null}
                {updateReady || syncSnap.updateNeeded ? (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => {
                      void applyPwaUpdate()
                    }}
                  >
                    {t('shell.updateNow')}
                  </Button>
                ) : null}
                {headerOverride?.actions}
              </>
            }
            bell={
              <NotificationBell
                unreadCount={notificationsState.unreadCount}
                open={bellOpen}
                onClick={() => {
                  setBellLoaded(true)
                  setBellOpen((prev) => !prev)
                }}
                ariaLabel={t('shell.notifications')}
              />
            }
          />

          {/* Scrollable page area + floating drawer & feedback overlay */}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div
                className={
                  headerOverride?.flush
                    ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                    : 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6'
                }
              >
                {syncSnap.staleOver4HoursCount > 0 ? (
                  <Notice
                    tone="warn"
                    className={noticeClass}
                    title={t('shell.staleOpsWarnTitle', {
                      count: syncSnap.staleOver4HoursCount,
                    })}
                    body={t('shell.staleOpsWarnBody')}
                  />
                ) : null}

                {syncSnap.clockWrong ? (
                  <Notice
                    tone="warn"
                    className={noticeClass}
                    title={t('shell.clockWrongWarnTitle')}
                    body={t('shell.clockWrongWarnBody')}
                  />
                ) : null}

                {restoringRoute ? null : isStorePhone &&
                  enabledModules.length === 0 ? (
                  <Notice tone="info" title={t('auth:storePhoneWrongRole')} />
                ) : (
                  <PanelErrorBoundary
                    resetKey={location.pathname}
                    title={t('shell.panelErrorTitle')}
                    body={t('shell.panelErrorBody')}
                    retryLabel={t('actions.tryAgain')}
                    onErrorCapture={(errorCode) => {
                      void recordLocalAppError({
                        hospitalCode: normalizedCode,
                        deviceNumber:
                          authOverview?.computer?.device_number ?? null,
                        screen: location.pathname,
                        errorCode,
                      })
                    }}
                  >
                    <Outlet context={outletContext} />
                  </PanelErrorBoundary>
                )}
              </div>
            </main>

            <FeedbackViewport
              soundEnabled={authOverview?.computer?.sound_enabled ?? true}
            />
          </div>
        </div>

        {/* Mobile menu drawer (270 px over backdrop below 900 px) */}
        {mobileMenuOpen ? (
          <div
            data-slot="mobile-menu-drawer"
            className="fixed inset-0 z-40 flex md:hidden"
          >
            <div className="h-full w-72 max-w-full shadow-lg">
              <SideMenu
                brand={
                  <HospitalMark
                    shortName={brand.shortName}
                    fullName={brand.name}
                    logoUrl={brand.logo}
                    variant="side"
                  />
                }
                entries={menuEntries}
                ariaLabel={t('menu.navigationLabel')}
                connectionLabel={menuConnectionLabel}
                connectionSubLabel={menuConnectionSubLabel}
                connectionOk={menuConnectionOk}
                onConnectionClick={() => {
                  setMobileMenuOpen(false)
                  setSyncDialogLoaded(true)
                  setSyncDialogOpen(true)
                }}
                personInitials={personInitials}
                personName={unlockedStaff.full_name}
                personDetail={personDetail}
                onPersonClick={() => {
                  setMobileMenuOpen(false)
                  setStaffDialogLoaded(true)
                  setStaffDialogOpen(true)
                }}
                signOutLabel={t('shell.lock')}
                onSignOut={() => {
                  setMobileMenuOpen(false)
                  lockNow()
                }}
                className="w-full"
              />
            </div>
            <button
              type="button"
              aria-label={t('menu.closeMenu')}
              onClick={() => setMobileMenuOpen(false)}
              className="flex-1 bg-veil"
            />
          </div>
        ) : null}

        {bellLoaded || bellOpen ? (
          <Suspense fallback={null}>
            <LazyNotificationPanel
              open={bellOpen}
              hospitalCode={normalizedCode}
              staffId={unlockedStaff.staff_id}
              timeZone={clinicRecord?.time_zone}
              offlineTitle={offlineLabel}
              offlineBody={
                offlineLabel ? t('shell.statusOfflineDetail') : undefined
              }
              items={notificationsState.items}
              onClose={() => setBellOpen(false)}
              onOpenConnection={() => {
                setSyncDialogLoaded(true)
                setSyncDialogOpen(true)
              }}
            />
          </Suspense>
        ) : null}

        {/* Connection details & Needs attention dialog */}
        {syncDialogLoaded || syncDialogOpen ? (
          <PanelErrorBoundary
            resetKey={`sync-dialog:${syncDialogOpen ? 'open' : 'closed'}`}
            asDialog
            dialogOpen={syncDialogOpen}
            onDialogOpenChange={setSyncDialogOpen}
            title={t('shell.panelErrorTitle')}
            body={t('shell.panelErrorBody')}
            retryLabel={t('actions.tryAgain')}
            closeLabel={t('actions.close')}
            onErrorCapture={(errorCode) => {
              void recordLocalAppError({
                hospitalCode: normalizedCode,
                deviceNumber: authOverview?.computer?.device_number ?? null,
                screen: `${location.pathname}#connection`,
                errorCode,
              })
            }}
          >
            <Suspense fallback={null}>
              <LazyConnectionDialog
                open={syncDialogOpen}
                onOpenChange={setSyncDialogOpen}
                hospitalCode={normalizedCode}
                clinicId={clinicId}
                clinicTimeZone={clinicRecord?.time_zone}
                deviceId={deviceId}
                currentStaff={{
                  staffId: unlockedStaff.staff_id,
                  username: unlockedStaff.username,
                  fullName: unlockedStaff.full_name,
                  roles: unlockedStaff.roles,
                }}
                onReauthRequested={(staffId, username) => {
                  if (staffId === unlockedStaff.staff_id) {
                    openLoginAgain()
                    return
                  }
                  setUnlockedStaff(null)
                  setAuthSubFlow({ kind: 'login', prefillUsername: username })
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        ) : null}

        {/* Person menu dialog */}
        {staffDialogLoaded || staffDialogOpen ? (
          <PanelErrorBoundary
            resetKey={`person-dialog:${staffDialogOpen ? 'open' : 'closed'}`}
            asDialog
            dialogOpen={staffDialogOpen}
            onDialogOpenChange={setStaffDialogOpen}
            title={t('shell.panelErrorTitle')}
            body={t('shell.panelErrorBody')}
            retryLabel={t('actions.tryAgain')}
            closeLabel={t('actions.close')}
            onErrorCapture={(errorCode) => {
              void recordLocalAppError({
                hospitalCode: normalizedCode,
                deviceNumber: authOverview?.computer?.device_number ?? null,
                screen: `${location.pathname}#person`,
                errorCode,
              })
            }}
          >
            <Suspense fallback={null}>
              <LazyPersonMenuDialog
                open={staffDialogOpen}
                onOpenChange={setStaffDialogOpen}
                hospitalCode={normalizedCode}
                staff={{
                  staffId: unlockedStaff.staff_id,
                  username: unlockedStaff.username,
                  fullName: unlockedStaff.full_name,
                  roles: unlockedStaff.roles,
                }}
                deviceName={deviceLabel}
                unsentCount={unsentForStaff}
                online={effectiveOnline}
                onChangePin={() =>
                  setAuthSubFlow({
                    kind: 'choose_pin',
                    staffId: unlockedStaff.staff_id,
                    fromMenu: true,
                  })
                }
                onChangePassword={() =>
                  setAuthSubFlow({
                    kind: 'set_password',
                    username: unlockedStaff.username,
                    staffId: unlockedStaff.staff_id,
                    isForcedFirstLogin: false,
                  })
                }
                onLock={lockNow}
                onSignedOut={() => {
                  void clearPersonDraft(
                    normalizedCode,
                    unlockedStaff.staff_id,
                    '__route__',
                  )
                  lockNow()
                }}
              />
            </Suspense>
          </PanelErrorBoundary>
        ) : null}

        <BodyText className="hidden" aria-hidden="true">
          {brand.shortName}
        </BodyText>
      </div>
    </AppHeaderContext.Provider>
  )
}
