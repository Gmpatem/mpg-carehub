import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuIcon, XIcon } from 'lucide-react'
import { NavLink, Outlet, useParams } from 'react-router'
import { cn } from 'cn'
import { getEnabledMenuItems, type ModuleSettings } from '@/app/modules'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { ErrorState } from '@/components/shared/ErrorState'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { SyncStatus } from '@/components/shared/SyncStatus'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { applyBrandColour, BRAND } from '@/config/brand'
import {
  hospitalPath,
  isValidHospitalCode,
  moduleListToSettings,
  normalizeHospitalCode,
  syncManifestLink,
  type HospitalBrand,
} from '@/config/hospital'
import { resolveHospitalSettings, useHospitalRecord } from '@/db/hospital'
import { requestPersistentStorage } from '@/db/persistence'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import { loadHospitalBrand, readCachedHospitalBrand } from '@/sync/brand'
import { applyPwaUpdate, subscribePwaUpdate } from '@/sync/pwa'

export function AppShell({ modules }: { modules?: ModuleSettings }) {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const validSyntax = isValidHospitalCode(normalizedCode)
  const { t, i18n } = useTranslation(['common', 'auth'])
  const clinicRecord = useHospitalRecord(normalizedCode)
  const resolvedHospital = clinicRecord
    ? resolveHospitalSettings(clinicRecord)
    : null

  const [brandState, setBrandState] = useState<{
    code: string
    status: 'loading' | 'ok' | 'not_found' | 'connection_error'
    brand: HospitalBrand | null
  }>(() => {
    const cached = validSyntax ? readCachedHospitalBrand(normalizedCode) : null
    if (cached) {
      applyBrandColour(cached.colour)
      syncManifestLink(normalizedCode)
      return { code: normalizedCode, status: 'ok', brand: cached }
    }
    return {
      code: normalizedCode,
      status: validSyntax ? 'loading' : 'not_found',
      brand: null,
    }
  })

  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [updateReady, setUpdateReady] = useState(false)
  const [syncDialogOpen, setSyncDialogOpen] = useState(false)
  const [staffDialogOpen, setStaffDialogOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    void requestPersistentStorage()
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    const unsubscribeUpdate = subscribePwaUpdate(setUpdateReady)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      unsubscribeUpdate()
    }
  }, [])

  useEffect(() => {
    if (!resolvedHospital) return
    applyBrandColour(resolvedHospital.colour)
    document.title = resolvedHospital.shortName
  }, [resolvedHospital])

  const applyLookup = useCallback(async () => {
    if (!validSyntax) {
      syncManifestLink(null)
      applyBrandColour(null)
      return
    }
    syncManifestLink(normalizedCode)
    return await loadHospitalBrand(normalizedCode)
  }, [normalizedCode, validSyntax])

  useEffect(() => {
    if (!validSyntax) {
      syncManifestLink(null)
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
        document.title = result.brand.shortName
        setBrandState({
          code: normalizedCode,
          status: 'ok',
          brand: result.brand,
        })
      } else {
        syncManifestLink(null)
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
  }, [normalizedCode, validSyntax, retryCount, applyLookup])

  if (!validSyntax || brandState.status === 'not_found') {
    return <HospitalCodePage invalidAddress />
  }

  if (brandState.status === 'connection_error') {
    return (
      <CenteredCard width="login" title={BRAND.productName}>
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
  const enabledModules = getEnabledMenuItems(effectiveModules)
  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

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
              {t('shell.staffNameSample')}
            </span>
            <span className="text-sm text-ink-quiet">
              {t('shell.computerNameSample')}
            </span>
          </button>

          <Button
            type="button"
            variant="other"
            size="sm"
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
            state={online ? 'online' : 'offline'}
            label={online ? t('shell.statusOnline') : t('shell.statusOffline')}
            detail={
              online
                ? t('shell.statusOnlineDetail', { time: '10:42' })
                : t('shell.statusOfflineDetail')
            }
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
                    {t('shell.staffNameSample')}
                  </span>
                  <span className="text-sm text-ink-quiet">
                    {t('shell.computerNameSample')}
                  </span>
                </button>

                <Button
                  type="button"
                  variant="other"
                  size="sm"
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

              <Outlet />
            </div>
          </main>

          <FeedbackViewport />
        </div>
      </div>

      {/* Sync details dialog */}
      <Dialog open={syncDialogOpen} onOpenChange={setSyncDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('shell.syncDetailsTitle')}</DialogTitle>
            <DialogDescription>{t('shell.syncDetailsBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setSyncDialogOpen(false)}
            >
              {t('actions.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Person / language dialog (used at 900-1199 px and on name click) */}
      <Dialog open={staffDialogOpen} onOpenChange={setStaffDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('shell.staffNameSample')}</DialogTitle>
            <DialogDescription>
              {t('shell.computerNameSample')}
            </DialogDescription>
          </DialogHeader>
          <Choice<AppLanguage>
            ariaLabel={t('shell.languageLabel')}
            value={currentLang}
            onChange={(lang) => {
              void setAppLanguage(lang)
            }}
            options={[
              { value: 'en', label: t('shell.english') },
              { value: 'fr', label: t('shell.french') },
            ]}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setStaffDialogOpen(false)}
            >
              {t('actions.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
