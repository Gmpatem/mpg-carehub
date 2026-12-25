import { resolveBrandFilesBaseUrl } from '@/config/brandUrl'

export { resolveBrandFilesBaseUrl }

export const BRAND_FILES_BASE_URL = resolveBrandFilesBaseUrl({
  explicitBrandUrl: import.meta.env.VITE_BRAND_FILES_URL,
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
})

export interface HospitalBrand {
  code: string
  name: string
  shortName: string
  colour: string
  logo?: string
  icon192?: string
}

const CODE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/

export type ModuleCode =
  'cashier' | 'patients' | 'pharmacy' | 'inventory' | 'reports' | 'settings'

export type ModuleSettings = Record<ModuleCode, boolean>

export function normalizeModuleSettings(
  settings: ModuleSettings,
): ModuleSettings {
  const hasPharmacy = Boolean(settings.pharmacy && settings.inventory)
  return {
    cashier: true,
    patients: true,
    pharmacy: hasPharmacy,
    inventory: hasPharmacy,
    reports: true,
    settings: true,
  }
}

export function moduleListToSettings(
  modulesList: readonly string[],
): ModuleSettings {
  const set = new Set(modulesList)
  const hasPharmacy = set.has('pharmacy') && set.has('inventory')
  return {
    cashier: true,
    patients: true,
    pharmacy: hasPharmacy,
    inventory: hasPharmacy,
    reports: true,
    settings: true,
  }
}

export function normalizeHospitalCode(raw: string): string {
  return raw.trim().toLowerCase()
}

export function isValidHospitalCode(code: string): boolean {
  return CODE_PATTERN.test(code)
}

export function getHospitalCodeFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/h\/([^/]+)(?:\/|$)/)
  if (!match) return null
  const normalized = normalizeHospitalCode(decodeURIComponent(match[1]))
  return isValidHospitalCode(normalized) ? normalized : null
}

export function getRawHospitalSegmentFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/h\/([^/]+)(?:\/|$)/)
  return match ? decodeURIComponent(match[1]) : null
}

export function hospitalPath(code: string, subPath = ''): string {
  const cleanSub = subPath.replace(/^\/+/, '')
  return cleanSub ? `/h/${code}/${cleanSub}` : `/h/${code}/`
}

export function hospitalDbName(code: string): string {
  return `mpg-carehub-${code}`
}

export function brandFileUrl(code: string, fileName: string): string {
  if (/^(?:https?:|data:|\/)/.test(fileName)) {
    return fileName
  }
  return `${BRAND_FILES_BASE_URL}/${encodeURIComponent(code)}/${fileName}`
}

export function syncManifestLink(code: string | null) {
  if (typeof document === 'undefined') return
  const existing = document.querySelector<HTMLLinkElement>(
    'link[rel="manifest"]',
  )
  if (!code || !isValidHospitalCode(code)) {
    existing?.remove()
    return
  }
  const href = brandFileUrl(code, 'manifest.webmanifest')
  if (existing) {
    if (existing.getAttribute('href') !== href) {
      existing.setAttribute('href', href)
    }
    return
  }
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = href
  document.head.appendChild(link)
}

export function brandStorageKey(code: string): string {
  return `mpg-carehub:brand:${code}`
}
