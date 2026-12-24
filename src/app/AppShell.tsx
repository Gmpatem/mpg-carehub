import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuIcon, XIcon } from 'lucide-react'
import {
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router'
import { cn } from 'cn'
import { getEnabledMenuItems, type ModuleSettings } from '@/app/modules'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { ErrorState } from '@/components/shared/ErrorState'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { PanelErrorBoundary } from '@/components/shared/PanelErrorBoundary'
import { SyncStatus } from '@/components/shared/SyncStatus'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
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
import { resolveHospitalSettings, useHospitalRecord } from '@/db/hospital'
import { requestPersistentStorage } from '@/db/persistence'
import type { ComputerConfig, LocalStaffAuthRecord } from '@/db/types'
import { ChoosePinPage } from '@/features/auth/ChoosePinPage'
import { ComputerSetupPage } from '@/features/auth/ComputerSetupPage'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'
import { LockScreen } from '@/features/auth/LockScreen'
import { LoginPage } from '@/features/auth/LoginPage'
import { PersonMenuDialog } from '@/features/auth/PersonMenuDialog'
import { SetPasswordPage } from '@/features/auth/SetPasswordPage'
import { ConnectionDialog } from '@/features/sync/ConnectionDialog'
import { FirstDownloadPage } from '@/features/sync/FirstDownloadPage'
import { setAppLanguage, type AppLanguage } from '@/i18n'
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
} from '@/sync/brand'
import {
  initInstallPromptCapture,
  registerComputerAndReserveNumbers,
} from '@/sync/device'
import { recordLocalAppError } from '@/sync/errors'
import { applyPwaUpdate, subscribePwaUpdate } from '@/sync/pwa'
import {
  disposeHospitalSyncEngine,
  getHospitalSyncEngine,
  useSyncSnapshot,
} from '@/sync/receiver'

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
}: {
  modules?: ModuleSettings
  initialUnlockedStaff?: LocalStaffAuthRecord
  onUnlockedRolesChange?: (roles: string[] | undefined) => void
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
  const [setupOpen, setSetupOpen] = useState(false)
  const [authSubFlow, setAuthSubFlow] = useState<AuthSubFlow>({
    kind: 'default',
  })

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
  const [staffDialogOpen, setStaffDialogOpen] = useState(false)
  const [unsentForStaff, setUnsentForStaff] = useState(0)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  const lockNow = useCallback(() => {
    setStaffDialogOpen(false)
    setMobileMenuOpen(false)
    setSyncDialogOpen(false)
    setSetupOpen(false)
    setUnlockedStaff(null)
    setAuthSubFlow({ kind: 'default' })
  }, [])

  useEffect(() => {
    onUnlockedRolesChange?.(unlockedStaff?.roles)
  }, [unlockedStaff, onUnlockedRolesChange])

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

  // Start SyncEngine for valid hospital even while locked so sending/receiving continue
  useEffect(() => {
    if (!validSyntax || initialUnlockedStaff) return
    const engine = getHospitalSyncEngine(normalizedCode, {
      onStaffDeactivated: async (deactivatedIds) => {
        await syncDeactivatedStaffFromDb(normalizedCode)
        if (unlockedStaff && deactivatedIds.includes(unlockedStaff.staff_id)) {
          lockNow()
        }
      },
    })
    engine.start()
    return () => {
      disposeHospitalSyncEngine(normalizedCode)
    }
  }, [
    normalizedCode,
    validSyntax,
    initialUnlockedStaff,
    unlockedStaff,
    lockNow,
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

  // 10-minute inactivity auto-lock while unlocked
  useEffect(() => {
    if (!unlockedStaff || initialUnlockedStaff) return
    let timerId = window.setTimeout(lockNow, INACTIVITY_LOCK_MS)

    const resetTimer = () => {
      window.clearTimeout(timerId)
      timerId = window.setTimeout(lockNow, INACTIVITY_LOCK_MS)
    }

    const events = ['pointerdown', 'keydown', 'input', 'scroll'] as const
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

  // Persist current person's last visited route so PIN unlock restores their screen
  useEffect(() => {
    if (!unlockedStaff || initialUnlockedStaff) return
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
  }, [normalizedCode, location.pathname, unlockedStaff, initialUnlockedStaff])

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

  const navigatePersonToStart = async (
    person: LocalStaffAuthRecord,
    departmentOverride?: ComputerDepartment | null,
  ) => {
    const draft = await readPersonDraft(
      normalizedCode,
      person.staff_id,
      '__route__',
    )
    const draftPath =
      typeof draft?.data?.path === 'string' ? draft.data.path : ''
    const allowedMenu = getEnabledMenuItems(
      effectiveModules,
      person.roles,
      Boolean(clinicRecord?.is_sample),
    )
    const prefix = hospitalPath(normalizedCode)
    const currentSubPath = location.pathname.startsWith(prefix)
      ? location.pathname.slice(prefix.length).replace(/^\/+/, '')
      : ''
    const isSameLastPerson = knownPeople[0]?.staff_id === person.staff_id
    if (
      isSameLastPerson &&
      currentSubPath &&
      allowedMenu.some((item) => item.path === currentSubPath)
    ) {
      return
    }
    if (draftPath && allowedMenu.some((item) => item.path === draftPath)) {
      void navigate(hospitalPath(normalizedCode, draftPath), { replace: true })
      return
    }
    const compDept =
      departmentOverride ?? authOverview?.computer?.department ?? null
    const targetPath = resolveLandingSubPath(compDept, allowedMenu)
    void navigate(hospitalPath(normalizedCode, targetPath), { replace: true })
  }

  const enterAsPerson = (person: LocalStaffAuthRecord) => {
    if (!authOverview?.computer) {
      setSetupOpen(true)
    }
    setUnlockedStaff(person)
    setAuthSubFlow({ kind: 'default' })
    void navigatePersonToStart(person)
  }

  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const effectiveOnline = syncSnap.online || browserOnline

  const renderTopStripWrapper = (content: React.ReactNode) => (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <header className="flex h-strip shrink-0 items-center justify-between border-b border-line bg-warn-bg px-4 text-sm font-bold text-ink">
        <span>{t('shell.testDataBanner')}</span>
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
      </header>
      {content}
    </div>
  )

  if (!unlockedStaff) {
    if (authOverview === undefined) {
      return renderTopStripWrapper(null)
    }

    if (authSubFlow.kind === 'set_password') {
      return renderTopStripWrapper(
        <SetPasswordPage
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
        />,
      )
    }

    if (authSubFlow.kind === 'choose_pin') {
      return renderTopStripWrapper(
        <ChoosePinPage
          hospitalCode={normalizedCode}
          staffId={authSubFlow.staffId}
          onCancel={
            authSubFlow.fromMenu
              ? () => setAuthSubFlow({ kind: 'default' })
              : undefined
          }
          onSaved={() => {
            const person = knownPeople.find(
              (p) => p.staff_id === authSubFlow.staffId,
            )
            if (person) {
              enterAsPerson(person)
            } else {
              setAuthSubFlow({ kind: 'default' })
            }
          }}
        />,
      )
    }

    if (authSubFlow.kind === 'login' || knownPeople.length === 0) {
      return renderTopStripWrapper(
        <LoginPage
          hospitalCode={normalizedCode}
          brand={brand}
          initialUsername={
            authSubFlow.kind === 'login' ? authSubFlow.prefillUsername : ''
          }
          hasKnownPeople={knownPeople.length > 0}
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
        />,
      )
    }

    return renderTopStripWrapper(
      <LockScreen
        hospitalCode={normalizedCode}
        brand={brand}
        people={knownPeople}
        online={effectiveOnline}
        onUnlocked={(person) => enterAsPerson(person)}
        onSomeoneElse={(prefillUsername) =>
          setAuthSubFlow({ kind: 'login', prefillUsername })
        }
      />,
    )
  }

  // Voluntary Change Password / Change PIN triggered while already unlocked
  if (authSubFlow.kind === 'set_password') {
    return renderTopStripWrapper(
      <SetPasswordPage
        hospitalCode={normalizedCode}
        username={authSubFlow.username}
        staffId={authSubFlow.staffId}
        isForcedFirstLogin={false}
        onBack={() => setAuthSubFlow({ kind: 'default' })}
        onComplete={() => setAuthSubFlow({ kind: 'default' })}
      />,
    )
  }

  if (authSubFlow.kind === 'choose_pin') {
    return renderTopStripWrapper(
      <ChoosePinPage
        hospitalCode={normalizedCode}
        staffId={authSubFlow.staffId}
        onCancel={() => setAuthSubFlow({ kind: 'default' })}
        onSaved={() => setAuthSubFlow({ kind: 'default' })}
      />,
    )
  }

  if (!initialUnlockedStaff) {
    if (authOverview === undefined) {
      return renderTopStripWrapper(null)
    }

    if (setupOpen || !authOverview.computer) {
      return renderTopStripWrapper(
        <ComputerSetupPage
          hospitalCode={normalizedCode}
          brand={brand}
          staffRoles={unlockedStaff.roles}
          hasPharmacy={effectiveModules.pharmacy}
          existingDevices={authOverview.existingDevices}
          onSaveComputer={async ({
            label,
            department,
            existingConfig,
          }: {
            label: string
            department: ComputerDepartment
            existingConfig?: ComputerConfig | null
          }) =>
            registerComputerAndReserveNumbers({
              hospitalCode: normalizedCode,
              staffId: unlockedStaff.staff_id,
              clinicId: resolvedHospital?.id ?? '',
              label,
              department,
              existingDeviceId: existingConfig?.device_id,
              existingDeviceNumber: existingConfig?.device_number,
            })
          }
          onFinished={(savedConfig) => {
            setSetupOpen(false)
            void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
            void navigatePersonToStart(unlockedStaff, savedConfig.department)
          }}
        />,
      )
    }

    if (!authOverview.initialDownloadDone && !syncSnap.initialDownloadDone) {
      return renderTopStripWrapper(
        <FirstDownloadPage
          hospitalCode={normalizedCode}
          brand={brand}
          onRetry={() => {
            void getHospitalSyncEngine(normalizedCode).triggerSyncNow()
          }}
        />,
      )
    }
  }

  const enabledModules = getEnabledMenuItems(
    effectiveModules,
    unlockedStaff.roles,
    Boolean(clinicRecord?.is_sample),
  )
  const deviceLabel =
    authOverview?.computer?.label ?? t('shell.computerNameSample')
  const deviceId = authOverview?.computer?.device_id ?? ''
  const clinicId = resolvedHospital?.id ?? ''

  const syncStatusState =
    syncSnap.problemCount > 0
      ? 'problem'
      : syncSnap.phase === 'sending'
        ? 'sending'
        : syncSnap.online
          ? 'online'
          : 'offline'

  const formattedLastSync = syncSnap.lastSyncAt
    ? new Date(syncSnap.lastSyncAt).toLocaleTimeString(
        currentLang === 'fr' ? 'fr-FR' : 'en-US',
        { hour: '2-digit', minute: '2-digit' },
      )
    : t('shell.connectionNever')

  const syncLabel =
    syncStatusState === 'problem'
      ? t('shell.statusProblem', { count: syncSnap.problemCount })
      : syncStatusState === 'sending'
        ? t('shell.statusSending', {
            count: Math.max(1, syncSnap.waitingCount),
          })
        : syncStatusState === 'online'
          ? t('shell.statusOnline')
          : t('shell.statusOffline')

  const syncDetail =
    syncStatusState === 'online'
      ? t('shell.statusOnlineDetail', { time: formattedLastSync })
      : syncStatusState === 'offline'
        ? syncSnap.waitingCount > 0
          ? `${t('shell.statusOfflineDetail')} ${t('shell.statusOfflineWaiting', { count: syncSnap.waitingCount })}`
          : t('shell.statusOfflineDetail')
        : undefined

  const renderNavLinks = (compact: boolean) => (
    <nav
      aria-label={t('menu.navigationLabel')}
      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto"
    >
      {enabledModules.map((mod) => {
        const Icon = mod.Icon
        const to = hospitalPath(normalizedCode, mod.path)
        return (
          <NavLink
            key={mod.id}
            to={to}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              cn(
                'flex shrink-0 items-center rounded-md outline-none transition-colors duration-100 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
                compact
                  ? 'min-h-control-lg flex-col justify-center gap-1 px-1 py-1.5 text-center text-sm leading-tight'
                  : 'min-h-control gap-3 px-3 py-1.5 text-left text-base leading-tight',
                isActive
                  ? 'bg-main-soft font-bold text-main-dark'
                  : 'font-normal text-ink-menu hover:bg-page',
              )
            }
          >
            <Icon className="size-5 shrink-0" />
            <span>{t(mod.labelKey)}</span>
          </NavLink>
        )
      })}
    </nav>
  )

  return (
    <div className="flex h-screen overflow-hidden bg-page text-ink">
      {/* Desktop & compact tablet side menu */}
      <aside className="hidden h-full shrink-0 flex-col justify-between overflow-hidden border-r border-line bg-surface md:flex md:w-menu-sm md:px-1.5 md:py-3 lg:w-menu lg:p-3">
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          <div className="hidden shrink-0 lg:block">
            <HospitalMark
              shortName={brand.shortName}
              fullName={brand.name}
              logoUrl={brand.logo}
              variant="menu"
            />
          </div>
          <div className="block shrink-0 lg:hidden">
            <HospitalMark
              shortName={brand.shortName}
              fullName={brand.name}
              logoUrl={brand.logo}
              variant="menu-compact"
            />
          </div>

          <div className="hidden min-h-0 flex-1 flex-col lg:flex">
            {renderNavLinks(false)}
          </div>
          <div className="flex min-h-0 flex-1 flex-col lg:hidden">
            {renderNavLinks(true)}
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-line-soft pt-3">
          <button
            type="button"
            onClick={() => setStaffDialogOpen(true)}
            className="flex flex-col items-start rounded-md px-2 py-2 text-left outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
          >
            <span className="text-base font-semibold text-ink">
              {unlockedStaff.full_name}
            </span>
            <span className="text-sm text-ink-quiet">{deviceLabel}</span>
          </button>

          <Button
            type="button"
            variant="other"
            size="sm"
            onClick={lockNow}
            className="w-full md:px-1.5 lg:px-3"
          >
            {t('shell.lock')}
          </Button>

          <div className="hidden lg:flex">
            <Choice<AppLanguage>
              ariaLabel={t('shell.languageLabel')}
              value={currentLang}
              equalWidth
              onChange={(lang) => {
                void setAppLanguage(lang)
              }}
              options={[
                { value: 'en', label: t('shell.english') },
                { value: 'fr', label: t('shell.french') },
              ]}
              className="w-full"
            />
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top strip (28 px high on tablet/desktop) */}
        <header className="flex min-h-strip shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-warn-bg px-4 text-sm font-bold text-ink md:h-strip">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 md:hidden">
              <Button
                type="button"
                variant="other"
                size="sm"
                aria-label={
                  mobileMenuOpen ? t('menu.closeMenu') : t('menu.openMenu')
                }
                onClick={() => setMobileMenuOpen((prev) => !prev)}
              >
                {mobileMenuOpen ? <XIcon /> : <MenuIcon />}
                <span>{t('menu.openMenu')}</span>
              </Button>
              <HospitalMark shortName={brand.shortName} variant="header" />
            </div>
            <span>{t('shell.testDataBanner')}</span>
          </div>

          <SyncStatus
            state={syncStatusState}
            label={syncLabel}
            detail={syncDetail}
            onClick={() => setSyncDialogOpen(true)}
          />
        </header>

        {/* Scrollable page area + floating drawer & feedback overlay */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {mobileMenuOpen ? (
            <div
              data-slot="mobile-menu-drawer"
              className="absolute inset-x-0 top-0 z-30 flex max-h-full flex-col gap-3 overflow-hidden border-b border-line bg-surface p-3 shadow-lg md:hidden"
            >
              {renderNavLinks(false)}
              <div className="flex shrink-0 flex-col gap-2 border-t border-line-soft pt-3">
                <button
                  type="button"
                  onClick={() => setStaffDialogOpen(true)}
                  className="flex flex-col items-start rounded-md px-2 py-2 text-left outline-none hover:bg-page focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2"
                >
                  <span className="text-base font-semibold text-ink">
                    {unlockedStaff.full_name}
                  </span>
                  <span className="text-sm text-ink-quiet">{deviceLabel}</span>
                </button>

                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={lockNow}
                  className="w-full"
                >
                  {t('shell.lock')}
                </Button>

                <Choice<AppLanguage>
                  ariaLabel={t('shell.languageLabel')}
                  value={currentLang}
                  equalWidth
                  onChange={(lang) => {
                    void setAppLanguage(lang)
                  }}
                  options={[
                    { value: 'en', label: t('shell.english') },
                    { value: 'fr', label: t('shell.french') },
                  ]}
                />
              </div>
            </div>
          ) : null}

          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
              {updateReady ? (
                <Notice
                  tone="info"
                  title={t('shell.updateReady')}
                  action={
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
                  }
                />
              ) : null}

              {syncSnap.staleOver4HoursCount > 0 ? (
                <Notice
                  tone="warn"
                  title={t('shell.staleOpsWarnTitle', {
                    count: syncSnap.staleOver4HoursCount,
                  })}
                  body={t('shell.staleOpsWarnBody')}
                />
              ) : null}

              {syncSnap.clockWrong ? (
                <Notice
                  tone="warn"
                  title={t('shell.clockWrongWarnTitle')}
                  body={t('shell.clockWrongWarnBody')}
                />
              ) : null}

              <PanelErrorBoundary
                resetKey={location.pathname}
                title={t('shell.panelErrorTitle')}
                body={t('shell.panelErrorBody')}
                retryLabel={t('actions.tryAgain')}
                onErrorCapture={(errorCode) => {
                  void recordLocalAppError({
                    hospitalCode: normalizedCode,
                    deviceNumber: authOverview?.computer?.device_number ?? null,
                    screen: location.pathname,
                    errorCode,
                  })
                }}
              >
                <Outlet context={{ activeStaffId: unlockedStaff.staff_id }} />
              </PanelErrorBoundary>
            </div>
          </main>

          <FeedbackViewport />
        </div>
      </div>

      {/* Connection details & Needs attention dialog */}
      <ConnectionDialog
        open={syncDialogOpen}
        onOpenChange={setSyncDialogOpen}
        hospitalCode={normalizedCode}
        clinicId={clinicId}
        deviceId={deviceId}
        currentStaff={{
          staffId: unlockedStaff.staff_id,
          username: unlockedStaff.username,
          fullName: unlockedStaff.full_name,
          roles: unlockedStaff.roles,
        }}
        onReauthRequested={(_staffId, username) => {
          setUnlockedStaff(null)
          setAuthSubFlow({ kind: 'login', prefillUsername: username })
        }}
      />

      {/* Person menu dialog */}
      <PersonMenuDialog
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

      <BodyText className="hidden" aria-hidden="true">
        {brand.shortName}
      </BodyText>
    </div>
  )
}
