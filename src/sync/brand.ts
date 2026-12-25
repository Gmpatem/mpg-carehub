import {
  brandFileUrl,
  brandStorageKey,
  isValidHospitalCode,
  normalizeHospitalCode,
  type HospitalBrand,
} from '@/config/hospital'

export const BRAND_CACHE_NAME = 'hospital-brand-files'

export type BrandLookupResult =
  | { status: 'ok'; brand: HospitalBrand }
  | { status: 'not_found' }
  | { status: 'connection_error' }

export function syncFaviconLink(iconUrl: string | null) {
  if (typeof document === 'undefined') return
  const existing =
    document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!iconUrl) {
    existing?.remove()
    return
  }
  const link = existing ?? document.createElement('link')
  link.rel = 'icon'
  link.type = 'image/png'
  link.href = iconUrl
  if (!existing) {
    document.head.appendChild(link)
  }
}

function isCacheableAssetResponse(response: Response): boolean {
  if (!response.ok) return false
  const contentType = response.headers.get('content-type') ?? ''
  return !contentType.includes('text/html')
}

export function readCachedHospitalBrand(code: string): HospitalBrand | null {
  if (typeof window === 'undefined') return null
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized)) return null
  try {
    const raw = window.localStorage.getItem(brandStorageKey(normalized))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<HospitalBrand>
    if (
      typeof parsed.name === 'string' &&
      typeof parsed.shortName === 'string' &&
      typeof parsed.colour === 'string'
    ) {
      return {
        code: normalized,
        name: parsed.name,
        shortName: parsed.shortName,
        colour: parsed.colour,
        logo:
          typeof parsed.logo === 'string'
            ? brandFileUrl(normalized, parsed.logo)
            : undefined,
        icon192:
          typeof parsed.icon192 === 'string'
            ? brandFileUrl(normalized, parsed.icon192)
            : undefined,
      }
    }
  } catch {
    // Ignore invalid cached brand JSON
  }
  return null
}

export function writeCachedHospitalBrand(brand: HospitalBrand) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      brandStorageKey(brand.code),
      JSON.stringify(brand),
    )
  } catch {
    // Ignore storage quota errors
  }
}

async function waitForActiveServiceWorker(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof caches === 'undefined'
  ) {
    return false
  }
  try {
    const registration = await navigator.serviceWorker.ready
    const active = registration.active
    if (!active) return false
    if (active.state === 'activated') return true
    await new Promise<void>((resolve) => {
      const onChange = () => {
        if (active.state === 'activated') {
          active.removeEventListener('statechange', onChange)
          resolve()
        }
      }
      active.addEventListener('statechange', onChange)
    })
    return true
  } catch {
    return false
  }
}

async function cacheAssetUrl(
  cache: Cache,
  url: string,
): Promise<Response | null> {
  try {
    const res = await fetch(url)
    if (!isCacheableAssetResponse(res)) return null
    await cache.put(url, res.clone())
    return res
  } catch {
    return null
  }
}

async function cacheHospitalBrandAssets(code: string, brand: HospitalBrand) {
  const swReady = await waitForActiveServiceWorker()
  if (!swReady) return

  try {
    const cache = await caches.open(BRAND_CACHE_NAME)
    await cacheAssetUrl(cache, brandFileUrl(code, 'brand.json'))

    const manifestRes = await cacheAssetUrl(
      cache,
      brandFileUrl(code, 'manifest.webmanifest'),
    )
    if (manifestRes) {
      try {
        const manifest = (await manifestRes.json()) as {
          icons?: Array<{ src?: string }>
        }
        if (Array.isArray(manifest.icons)) {
          await Promise.all(
            manifest.icons
              .map((icon) => icon.src)
              .filter((src): src is string => typeof src === 'string' && !!src)
              .map((src) => cacheAssetUrl(cache, brandFileUrl(code, src))),
          )
        }
      } catch {
        // Ignore invalid manifest JSON
      }
    }

    if (brand.logo) {
      await cacheAssetUrl(cache, brand.logo)
    }
    if (brand.icon192) {
      await cacheAssetUrl(cache, brand.icon192)
    }
  } catch {
    // Ignore cache storage errors
  }
}

export async function loadHospitalBrand(
  rawCode: string,
): Promise<BrandLookupResult> {
  const code = normalizeHospitalCode(rawCode)
  if (!isValidHospitalCode(code)) {
    return { status: 'not_found' }
  }

  const cached = readCachedHospitalBrand(code)

  try {
    const response = await fetch(brandFileUrl(code, 'brand.json'))
    if (!response.ok) {
      if (cached) return { status: 'ok', brand: cached }
      if (response.status === 404) {
        return { status: 'not_found' }
      }
      if (response.status === 400) {
        const bodyText = await response.text().catch(() => '')
        if (bodyText.includes('not_found')) {
          return { status: 'not_found' }
        }
      }
      return { status: 'connection_error' }
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) {
      if (cached) return { status: 'ok', brand: cached }
      if (contentType.includes('text/html')) {
        const html = await response.text()
        if (html.includes('name="mpg-carehub"')) {
          return { status: 'not_found' }
        }
      }
      return { status: 'connection_error' }
    }

    const data = (await response.json()) as Partial<HospitalBrand>
    if (
      typeof data.name !== 'string' ||
      typeof data.shortName !== 'string' ||
      typeof data.colour !== 'string'
    ) {
      if (cached) return { status: 'ok', brand: cached }
      return { status: 'not_found' }
    }

    const brand: HospitalBrand = {
      code,
      name: data.name,
      shortName: data.shortName,
      colour: data.colour,
      logo:
        typeof data.logo === 'string'
          ? brandFileUrl(code, data.logo)
          : undefined,
      icon192:
        typeof data.icon192 === 'string'
          ? brandFileUrl(code, data.icon192)
          : undefined,
    }
    syncFaviconLink(brand.icon192 ?? null)
    writeCachedHospitalBrand(brand)
    void cacheHospitalBrandAssets(code, brand)

    return { status: 'ok', brand }
  } catch {
    if (cached) {
      return { status: 'ok', brand: cached }
    }
    return { status: 'connection_error' }
  }
}
