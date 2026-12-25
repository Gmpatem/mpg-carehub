import { BRAND_SURFACE_HEX, getBrandMainHex } from '@/config/brand'
import { readAppEnvironment } from '@/config/env'
import { brandFileUrl, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { getHospitalRecord } from '@/db/hospital'
import { renderHospitalBrandIcons } from '@/lib/brandIcons'
import { syncFaviconLink, writeCachedHospitalBrand } from '@/sync/brand'
import { ensureFreshStaffSession, fetchWithTimeout } from '@/sync/client'

export const PENDING_BRAND_FILES_KEY = 'pending_brand_files'

export interface PendingBrandFilesTask {
  maker_staff_id: string
  logo_for_icons_data_url?: string | null
  queued_at: string
}

export interface BrandFilesUploadResult {
  brand: {
    code: string
    name: string
    shortName: string
    colour: string
    icon192?: string
    logo?: string | null
    seq?: number
    version?: number
  }
}

export type BrandFilesUploader = (params: {
  hospitalCode: string
  accessToken: string
  formData: FormData
}) => Promise<BrandFilesUploadResult>

export const defaultBrandFilesUploader: BrandFilesUploader = async ({
  hospitalCode,
  accessToken,
  formData,
}) => {
  const { supabaseUrl, supabasePublishableKey } = readAppEnvironment()
  if (!supabaseUrl) {
    throw new Error('Supabase URL not configured')
  }
  const doFetch = fetchWithTimeout(20_000)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'X-Hospital-Code': normalizeHospitalCode(hospitalCode),
  }
  if (supabasePublishableKey) {
    headers.apikey = supabasePublishableKey
  }
  const res = await doFetch(`${supabaseUrl}/functions/v1/brand-files`, {
    method: 'POST',
    headers,
    body: formData,
  })
  if (!res.ok) {
    throw new Error(`brand-files failed (${res.status})`)
  }
  return (await res.json()) as BrandFilesUploadResult
}

export async function queueBrandFilesUpload(
  hospitalCode: string,
  task: PendingBrandFilesTask,
): Promise<void> {
  const db = getHospitalDb(normalizeHospitalCode(hospitalCode))
  await db.device_settings.put({
    key: PENDING_BRAND_FILES_KEY,
    value: task,
  })
}

async function resolveAdminSessionToken(
  code: string,
  preferredStaffId: string,
): Promise<string | null> {
  const db = getHospitalDb(code)
  const candidates: string[] = []
  const preferred = await db.local_staff_auth.get(preferredStaffId)
  if (
    preferred &&
    !preferred.session_expired &&
    preferred.roles.includes('admin')
  ) {
    candidates.push(preferred.staff_id)
  }
  const all = await db.local_staff_auth.toArray()
  for (const row of all) {
    if (
      !row.session_expired &&
      row.roles.includes('admin') &&
      row.staff_id !== preferredStaffId
    ) {
      candidates.push(row.staff_id)
    }
  }
  for (const staffId of candidates) {
    const auth = await ensureFreshStaffSession(code, staffId)
    if (auth.ok) {
      return auth.session.access_token
    }
  }
  return null
}

let activeBrandFlushPromise: Promise<boolean> | null = null

export async function flushPendingBrandFiles(
  hospitalCode: string,
  fallbackStaffId: string,
  options: {
    uploader?: BrandFilesUploader
    renderIcons?: typeof renderHospitalBrandIcons
  } = {},
): Promise<boolean> {
  if (activeBrandFlushPromise) {
    return activeBrandFlushPromise
  }

  const run = async (): Promise<boolean> => {
    const code = normalizeHospitalCode(hospitalCode)
    const db = getHospitalDb(code)
    const entry = await db.device_settings.get(PENDING_BRAND_FILES_KEY)
    const pending = entry?.value as PendingBrandFilesTask | undefined
    if (!pending) return true

    // Wait until all clinic.save ops are accepted by the server before rebuilding brand-files
    const pendingOps = await db.local_ops
      .where('status')
      .equals('pending')
      .toArray()
    if (pendingOps.some((op) => op.type === 'clinic.save')) {
      return false
    }

    const clinic = await getHospitalRecord(code)
    if (!clinic) return false

    const uploader = options.uploader ?? defaultBrandFilesUploader
    let accessToken = ''
    if (options.uploader) {
      accessToken = 'test-token'
    } else {
      const token = await resolveAdminSessionToken(
        code,
        pending.maker_staff_id || fallbackStaffId,
      )
      if (!token) return false
      accessToken = token
    }

    const iconRenderer = options.renderIcons ?? renderHospitalBrandIcons
    const icons = await iconRenderer({
      name: clinic.name,
      shortName: clinic.short_name,
      mainHex: getBrandMainHex(clinic.main_colour),
      whiteHex: BRAND_SURFACE_HEX,
      logoDataUrl: pending.logo_for_icons_data_url ?? clinic.logo,
    })

    const formData = new FormData()
    formData.append(
      'icon192',
      new Blob([new Uint8Array(icons.icon192)], { type: 'image/png' }),
      'icon-192.png',
    )
    formData.append(
      'icon512',
      new Blob([new Uint8Array(icons.icon512)], { type: 'image/png' }),
      'icon-512.png',
    )
    formData.append(
      'iconMaskable512',
      new Blob([new Uint8Array(icons.iconMaskable512)], { type: 'image/png' }),
      'icon-maskable-512.png',
    )

    try {
      const res = await uploader({
        hospitalCode: code,
        accessToken,
        formData,
      })
      const nextIcon192 = res.brand.icon192
        ? brandFileUrl(code, res.brand.icon192)
        : undefined
      const nextLogo = res.brand.logo
        ? brandFileUrl(code, res.brand.logo)
        : undefined
      writeCachedHospitalBrand({
        code,
        name: res.brand.name,
        shortName: res.brand.shortName,
        colour: res.brand.colour,
        icon192: nextIcon192,
        logo: nextLogo,
      })
      if (nextIcon192) {
        syncFaviconLink(nextIcon192)
      }
      await db.transaction('rw', [db.device_settings, db.clinics], async () => {
        await db.device_settings.delete(PENDING_BRAND_FILES_KEY)
        if (typeof res.brand.version === 'number') {
          await db.clinics.update(clinic.id, {
            brand_files_seq: res.brand.seq ?? clinic.last_seq,
            brand_files_version: res.brand.version,
          })
        }
      })
      notifyHospitalDbChanged(code)
      return true
    } catch {
      return false
    }
  }

  activeBrandFlushPromise = run().finally(() => {
    activeBrandFlushPromise = null
  })
  return activeBrandFlushPromise
}
