import { useEffect, useState } from 'react'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { loadWithRetry } from '@/lib/lazyWithRetry'
import authEn from './en/auth.json'
import commonEn from './en/common.json'
import authFr from './fr/auth.json'
import commonFr from './fr/common.json'

export type AppLanguage = 'en' | 'fr'
export type LazyI18nNamespace =
  | 'patients'
  | 'settings'
  | 'cashier'
  | 'pharmacy'
  | 'inventory'
  | 'reports'
  | 'notifications'
  | 'home'

const LANG_STORAGE_KEY = 'mpg-carehub:lang'

function getInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en'
  const stored = window.localStorage.getItem(LANG_STORAGE_KEY)
  if (stored === 'fr' || stored === 'en') return stored
  return 'en'
}

export function setAppLanguage(lang: AppLanguage) {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang)
    document.documentElement.lang = lang
  }
  return i18n.changeLanguage(lang)
}

const namespaceLoads = new Map<LazyI18nNamespace, Promise<void>>()

async function loadNamespaceModules(
  ns: LazyI18nNamespace,
): Promise<
  [{ default: Record<string, unknown> }, { default: Record<string, unknown> }]
> {
  switch (ns) {
    case 'patients':
      return Promise.all([
        import('./en/patients.json'),
        import('./fr/patients.json'),
      ])
    case 'settings':
      return Promise.all([
        import('./en/settings.json'),
        import('./fr/settings.json'),
      ])
    case 'cashier':
      return Promise.all([
        import('./en/cashier.json'),
        import('./fr/cashier.json'),
      ])
    case 'pharmacy':
      return Promise.all([
        import('./en/pharmacy.json'),
        import('./fr/pharmacy.json'),
      ])
    case 'inventory':
      return Promise.all([
        import('./en/inventory.json'),
        import('./fr/inventory.json'),
      ])
    case 'reports':
      return Promise.all([
        import('./en/reports.json'),
        import('./fr/reports.json'),
      ])
    case 'notifications':
      return Promise.all([
        import('./en/notifications.json'),
        import('./fr/notifications.json'),
      ])
    case 'home':
      return Promise.all([
        import('./en/home.json'),
        import('./fr/home.json'),
      ])
  }
}

async function loadLazyNamespace(ns: LazyI18nNamespace): Promise<void> {
  if (i18n.hasResourceBundle('en', ns) && i18n.hasResourceBundle('fr', ns)) {
    return
  }
  const pending = namespaceLoads.get(ns)
  if (pending) return pending

  const promise = (async () => {
    const [enMod, frMod] = await loadNamespaceModules(ns)
    i18n.addResourceBundle('en', ns, enMod.default, true, true)
    i18n.addResourceBundle('fr', ns, frMod.default, true, true)
  })().catch((err) => {
    namespaceLoads.delete(ns)
    throw err
  })

  namespaceLoads.set(ns, promise)
  return promise
}

export function hasI18nNamespaces(
  namespaces: readonly LazyI18nNamespace[],
): boolean {
  return namespaces.every(
    (ns) =>
      i18n.hasResourceBundle('en', ns) && i18n.hasResourceBundle('fr', ns),
  )
}

export function ensureI18nNamespaces(
  namespaces: readonly LazyI18nNamespace[],
): Promise<void> {
  if (hasI18nNamespaces(namespaces)) return Promise.resolve()
  return Promise.all(namespaces.map((ns) => loadLazyNamespace(ns))).then(
    () => undefined,
  )
}

export function useI18nNamespaces(
  namespaces: readonly LazyI18nNamespace[],
): boolean {
  const nsKey = namespaces.join(',')
  const [ready, setReady] = useState(() => hasI18nNamespaces(namespaces))
  const [loadError, setLoadError] = useState<Error | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (hasI18nNamespaces(namespaces)) {
      setReady(true)
      setLoadError(null)
      return
    }
    let cancelled = false
    setLoadError(null)
    void loadWithRetry(() => ensureI18nNamespaces(namespaces), 3)
      .then(() => {
        if (!cancelled) {
          setReady(true)
          setLoadError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err
              : new Error('Could not load page texts.'),
          )
        }
      })
    return () => {
      cancelled = true
    }
    // nsKey stabilizes the namespace list across renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nsKey, attempt])

  useEffect(() => {
    if (!loadError || typeof window === 'undefined') return
    const onOnline = () => {
      setLoadError(null)
      setAttempt((a) => a + 1)
    }
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('online', onOnline)
    }
  }, [loadError])

  if (loadError) {
    throw loadError
  }

  return ready
}

void i18n.use(initReactI18next).init({
  lng: getInitialLanguage(),
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: {
    escapeValue: false,
  },
  resources: {
    en: {
      common: commonEn,
      auth: authEn,
    },
    fr: {
      common: commonFr,
      auth: authFr,
    },
  },
})

export default i18n
