export const BRAND_FILES_BASE_URL =
  import.meta.env.VITE_BRAND_FILES_URL || '/brand'

export interface HospitalBrand {
  code: string
  name: string
  shortName: string
  colour: string
  logo?: string
}

const CODE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/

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
  const base = BRAND_FILES_BASE_URL.replace(/\/+$/, '')
  return `${base}/${encodeURIComponent(code)}/${fileName}`
}

export function brandStorageKey(code: string): string {
  return `mpg-carehub:brand:${code}`
}
