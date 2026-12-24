import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuIcon, XIcon } from 'lucide-react'
import { NavLink, Outlet, useParams } from 'react-router'
import { cn } from 'cn'
import { getEnabledModules } from '@/app/modules'
import { Choice } from '@/components/shared/Choice'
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
import { applyBrandColour } from '@/config/brand'
import {
  hospitalPath,
  isValidHospitalCode,
  normalizeHospitalCode,
  type HospitalBrand,
} from '@/config/hospital'
import { HospitalCodePage } from '@/features/auth/HospitalCodePage'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import { loadHospitalBrand, readCachedHospitalBrand } from '@/sync/brand'
import { applyPwaUpdate, subscribePwaUpdate } from '@/sync/pwa'

function removeManifestLink() {
  if (typeof document === 'undefined') return
  const link = document.querySelector('link[rel="manifest"]')
  if (link) link.remove()
}

export function AppShell() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const validSyntax = isValidHospitalCode(normalizedCode)
  const { t, i18n } = useTranslation('common')

  const [brandState, setBrandState] = useState<{
    code: string
    status: 'loading' | 'ok' | 'not_found' | 'offline'
    brand: HospitalBrand | null
  }>(() => {
    const cached = validSyntax ? readCachedHospitalBrand(normalizedCode) : null
    if (cached) {
      applyBrandColour(cached.colour)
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

  useEffect(() => {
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
    if (!validSyntax) {
      removeManifestLink()
      applyBrandColour(null)
      return
    }

    let cancelled = false
    void loadHospitalBrand(normalizedCode).then((result) => {
      if (cancelled) return
      if (result.status === 'ok') {
        applyBrandColour(result.brand.colour)
        document.title = result.brand.shortName
        setBrandState({
          code: normalizedCode,
          status: 'ok',
          brand: result.brand,
        })
      } else {
        removeManifestLink()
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
  }, [normalizedCode, validSyntax])

  if (!validSyntax || brandState.status === 'not_found') {
    return <HospitalCodePage invalidAddress />
  }

  const brand =
    brandState.brand ??
    ({
      code: normalizedCode,
      name: normalizedCode,
      shortName: normalizedCode,
      colour: 'teal',
    } satisfies HospitalBrand)

  const enabledModules = getEnabledModules()
  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const renderNavLinks = (compact: boolean) => (
    <nav aria-label={t('menu.navigationLabel')} className="flex flex-col gap-1">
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
                'flex items-center rounded-md px-3 outline-none transition-colors duration-100 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
                compact
                  ? 'h-control-lg flex-col justify-center gap-1 px-1 text-center text-sm'
                  : 'h-control gap-3 text-base',
                isActive
                  ? 'bg-main-soft font-bold text-main-dark'
                  : 'font-normal text-ink-menu hover:bg-page',
              )
            }
          >
            <Icon className="size-5 shrink-0" />
            <span className="truncate">{t(mod.labelKey)}</span>
          </NavLink>
        )
      })}
    </nav>
  )

  return (
    <div className="flex min-h-screen bg-page text-ink">
      {/* Desktop & compact tablet side menu */}
      <aside className="hidden shrink-0 flex-col justify-between border-r border-line bg-surface p-3 md:flex md:w-menu-sm lg:w-menu">
        <div className="flex flex-col gap-4">
          <div className="hidden lg:block">
            <HospitalMark
              shortName={brand.shortName}
              fullName={brand.name}
              logoUrl={brand.logo}
              variant="menu"
            />
          </div>
          <div className="block lg:hidden">
            <HospitalMark
              shortName={brand.shortName}
              fullName={brand.name}
              logoUrl={brand.logo}
              variant="menu-compact"
            />
          </div>

          <div className="hidden lg:block">{renderNavLinks(false)}</div>
          <div className="block lg:hidden">{renderNavLinks(true)}</div>
        </div>

        <div className="flex flex-col gap-2 border-t border-line-soft pt-3">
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

          <Button type="button" variant="other" size="sm">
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
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top strip */}
        <header className="flex min-h-strip flex-wrap items-center justify-between gap-2 border-b border-line bg-warn-bg px-4 py-1 text-sm font-bold text-ink">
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
            label={
              online
                ? t('shell.statusOnline')
                : t('shell.statusOffline', { count: 0 })
            }
            detail={
              online
                ? t('shell.statusOnlineDetail', { time: '10:42' })
                : t('shell.statusOfflineDetail')
            }
            onClick={() => setSyncDialogOpen(true)}
          />
        </header>

        {/* Mobile upright tablet drawer */}
        {mobileMenuOpen ? (
          <div className="border-b border-line bg-surface p-3 md:hidden">
            {renderNavLinks(false)}
            <div className="mt-3 flex flex-col gap-2 border-t border-line-soft pt-3">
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
            </div>
          </div>
        ) : null}

        <main className="flex flex-1 flex-col gap-4 p-6">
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
        </main>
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
