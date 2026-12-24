import {
  brandFileUrl,
  brandStorageKey,
  isValidHospitalCode,
  normalizeHospitalCode,
  type HospitalBrand,
} from '@/config/hospital'

export type BrandLookupResult =
  | { status: 'ok'; brand: HospitalBrand }
  | { status: 'not_found' }
  | { status: 'offline' }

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
        logo: typeof parsed.logo === 'string' ? parsed.logo : undefined,
      }
    }
  } catch {
    // Ignore invalid cached brand JSON
  }
  return null
}

function writeCachedHospitalBrand(brand: HospitalBrand) {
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

export async function loadHospitalBrand(
  rawCode: string,
): Promise<BrandLookupResult> {
  const code = normalizeHospitalCode(rawCode)
  if (!isValidHospitalCode(code)) {
    return { status: 'not_found' }
  }

  try {
    const response = await fetch(brandFileUrl(code, 'brand.json'))
    if (!response.ok) {
      return { status: 'not_found' }
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) {
      return { status: 'not_found' }
    }
    const data = (await response.json()) as Partial<HospitalBrand>
    if (
      typeof data.name !== 'string' ||
      typeof data.shortName !== 'string' ||
      typeof data.colour !== 'string'
    ) {
      return { status: 'not_found' }
    }

    const brand: HospitalBrand = {
      code,
      name: data.name,
      shortName: data.shortName,
      colour: data.colour,
      logo: typeof data.logo === 'string' ? data.logo : undefined,
    }
    writeCachedHospitalBrand(brand)

    // Warm manifest and logo in the service worker cache for offline reopens.
    void fetch(brandFileUrl(code, 'manifest.webmanifest')).catch(() => {})
    if (brand.logo) {
      void fetch(brand.logo).catch(() => {})
    }

    return { status: 'ok', brand }
  } catch {
    const cached = readCachedHospitalBrand(code)
    if (cached) {
      return { status: 'ok', brand: cached }
    }
    return { status: 'offline' }
  }
}
