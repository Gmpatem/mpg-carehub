import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'

export interface AppEnvironment {
  supabaseUrl: string
  supabasePublishableKey: string
  appUrl: string
  staffEmailDomain: string
}

export function readAppEnvironment(): AppEnvironment {
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
  const supabasePublishableKey = (
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''
  ).trim()
  const appUrl = (
    import.meta.env.VITE_APP_URL ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  )
    .trim()
    .replace(/\/+$/, '')
  const staffEmailDomain = (import.meta.env.VITE_STAFF_EMAIL_DOMAIN ?? '')
    .trim()
    .toLowerCase()

  return {
    supabaseUrl,
    supabasePublishableKey,
    appUrl,
    staffEmailDomain,
  }
}

export function requireStaffEmailDomain(domainOverride?: string): string {
  const domain = (
    domainOverride ?? readAppEnvironment().staffEmailDomain
  ).trim()
  if (!domain) {
    throw new Error('VITE_STAFF_EMAIL_DOMAIN is not configured')
  }
  return domain.toLowerCase()
}

export function staffLoginEmail(
  hospitalCode: string,
  username: string,
  domainOverride?: string,
): string {
  const code = normalizeHospitalCode(hospitalCode)
  if (!isValidHospitalCode(code)) {
    throw new Error(`Invalid hospital code: ${hospitalCode}`)
  }
  const cleanUser = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
  if (!cleanUser) {
    throw new Error('Username is required')
  }
  const domain = requireStaffEmailDomain(domainOverride)
  return `${cleanUser}.${code}@${domain}`
}
