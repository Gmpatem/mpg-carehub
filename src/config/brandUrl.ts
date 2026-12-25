export const DEFAULT_BRAND_FILES_BASE_URL = '/brand'

export function resolveBrandFilesBaseUrl(params?: {
  explicitBrandUrl?: string
  supabaseUrl?: string
}): string {
  const explicit = (params?.explicitBrandUrl ?? '').trim().replace(/\/+$/, '')
  if (explicit) {
    return explicit
  }
  const supabase = (params?.supabaseUrl ?? '').trim().replace(/\/+$/, '')
  if (supabase) {
    return `${supabase}/storage/v1/object/public/brand`
  }
  return DEFAULT_BRAND_FILES_BASE_URL
}
