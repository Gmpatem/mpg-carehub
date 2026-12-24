import {
  authenticateStaffAction,
  corsHeaders,
  createAdminClient,
  jsonResponse,
  requireEnv,
} from '../_shared/auth.ts'

const MAX_ICON_BYTES = 1024 * 1024
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff]

const BRAND_MAIN_COLOURS: Record<string, string> = {
  teal: '#0b6e6e',
  blue: '#1f5fa8',
  green: '#2b6e3a',
  purple: '#65499f',
  plum: '#8c3563',
  slate: '#44586a',
}

function readPngDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 24) return null
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null
  }
  // Bytes 12..15 must be "IHDR"
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  }
}

function decodeLogoDataUrl(
  dataUrl: string,
): { bytes: Uint8Array; contentType: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg' } | null {
  const match = dataUrl.match(
    /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/,
  )
  if (!match) return null
  const contentType = match[1] as 'image/png' | 'image/jpeg'
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  if (contentType === 'image/png') {
    if (!readPngDimensions(bytes)) return null
    return { bytes, contentType, ext: 'png' }
  }
  if (
    bytes.length < 3 ||
    bytes[0] !== JPEG_SIGNATURE[0] ||
    bytes[1] !== JPEG_SIGNATURE[1] ||
    bytes[2] !== JPEG_SIGNATURE[2]
  ) {
    return null
  }
  return { bytes, contentType, ext: 'jpg' }
}

async function sha256ShortHex(chunks: Uint8Array[]): Promise<string> {
  let total = 0
  for (const c of chunks) total += c.length
  const combined = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    combined.set(c, offset)
    offset += c.length
  }
  const digest = await crypto.subtle.digest('SHA-256', combined)
  return Array.from(new Uint8Array(digest).slice(0, 4))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function readAndValidatePngFile(
  form: FormData,
  fieldName: string,
  expectedSize: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; message: string }> {
  const entry = form.get(fieldName)
  if (!(entry instanceof File)) {
    return { ok: false, message: `Missing PNG file field: ${fieldName}` }
  }
  if (entry.size === 0 || entry.size > MAX_ICON_BYTES) {
    return { ok: false, message: `Invalid file size for ${fieldName}` }
  }
  const bytes = new Uint8Array(await entry.arrayBuffer())
  const dims = readPngDimensions(bytes)
  if (!dims || dims.width !== expectedSize || dims.height !== expectedSize) {
    return {
      ok: false,
      message: `${fieldName} must be an exact ${expectedSize}x${expectedSize} PNG file.`,
    }
  }
  return { ok: true, bytes }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, {
      error: 'method_not_allowed',
      message: 'Use POST.',
    })
  }

  let adminClient: ReturnType<typeof createAdminClient>
  let appUrl: string
  let publicSupabaseUrl: string
  try {
    adminClient = createAdminClient()
    appUrl = requireEnv('APP_URL').replace(/\/+$/, '')
    publicSupabaseUrl = (
      Deno.env.get('PUBLIC_SUPABASE_URL')?.trim() || requireEnv('SUPABASE_URL')
    ).replace(/\/+$/, '')
  } catch (err) {
    return jsonResponse(500, {
      error: 'server_misconfigured',
      message: err instanceof Error ? err.message : 'Server configuration error',
    })
  }

  const authResult = await authenticateStaffAction(
    req,
    adminClient,
    'brand.manage',
    { allowMustChangePassword: true },
  )
  if (!authResult.ok) {
    return authResult.response
  }
  const { clinic } = authResult.context

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return jsonResponse(400, {
      error: 'invalid_form_data',
      message: 'Expected multipart/form-data with PNG icons.',
    })
  }

  const f192 = await readAndValidatePngFile(form, 'icon192', 192)
  if (!f192.ok) {
    return jsonResponse(400, { error: 'invalid_icon', message: f192.message })
  }
  const f512 = await readAndValidatePngFile(form, 'icon512', 512)
  if (!f512.ok) {
    return jsonResponse(400, { error: 'invalid_icon', message: f512.message })
  }
  const fMask = await readAndValidatePngFile(form, 'iconMaskable512', 512)
  if (!fMask.ok) {
    return jsonResponse(400, { error: 'invalid_icon', message: fMask.message })
  }

  const nextVersion = (clinic.brand_files_version ?? 0) + 1
  const encoder = new TextEncoder()
  const contentHash = await sha256ShortHex([
    encoder.encode(
      `${clinic.name}|${clinic.short_name}|${clinic.main_colour}|${clinic.logo ?? ''}`,
    ),
    f192.bytes,
    f512.bytes,
    fMask.bytes,
  ])
  const tag = `v${nextVersion}-${contentHash}`

  const bucketPrefix = `${clinic.code}`
  const publicBase = `${publicSupabaseUrl}/storage/v1/object/public/brand/${bucketPrefix}`

  const icon192Name = `icon-192-${tag}.png`
  const icon512Name = `icon-512-${tag}.png`
  const iconMaskName = `icon-maskable-512-${tag}.png`

  const uploads: Array<{
    path: string
    body: Uint8Array
    contentType: string
    cacheControl: string
  }> = [
    {
      path: `${bucketPrefix}/${icon192Name}`,
      body: f192.bytes,
      contentType: 'image/png',
      cacheControl: '60',
    },
    {
      path: `${bucketPrefix}/${icon512Name}`,
      body: f512.bytes,
      contentType: 'image/png',
      cacheControl: '60',
    },
    {
      path: `${bucketPrefix}/${iconMaskName}`,
      body: fMask.bytes,
      contentType: 'image/png',
      cacheControl: '60',
    },
  ]

  let logoPublicUrl: string | null = null
  if (clinic.logo) {
    const decodedLogo = decodeLogoDataUrl(clinic.logo)
    if (!decodedLogo) {
      return jsonResponse(400, {
        error: 'invalid_logo',
        message: 'Hospital logo must be a valid PNG or JPEG image.',
      })
    }
    const logoName = `logo-${tag}.${decodedLogo.ext}`
    logoPublicUrl = `${publicBase}/${logoName}`
    uploads.push({
      path: `${bucketPrefix}/${logoName}`,
      body: decodedLogo.bytes,
      contentType: decodedLogo.contentType,
      cacheControl: '60',
    })
  }

  const hospitalAppUrl = `${appUrl}/h/${clinic.code}/`
  const themeColor =
    BRAND_MAIN_COLOURS[clinic.main_colour] ?? BRAND_MAIN_COLOURS.teal

  const manifest = {
    id: hospitalAppUrl,
    name: clinic.name,
    short_name: clinic.short_name,
    start_url: hospitalAppUrl,
    scope: hospitalAppUrl,
    display: 'standalone',
    theme_color: themeColor,
    background_color: '#f3f7f7',
    icons: [
      {
        src: `${publicBase}/${icon192Name}`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `${publicBase}/${icon512Name}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `${publicBase}/${iconMaskName}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  }

  const brandJson = {
    code: clinic.code,
    name: clinic.name,
    shortName: clinic.short_name,
    colour: clinic.main_colour,
    icon192: `${publicBase}/${icon192Name}`,
    logo: logoPublicUrl,
    seq: clinic.last_seq,
    version: nextVersion,
  }

  uploads.push(
    {
      path: `${bucketPrefix}/manifest.webmanifest`,
      body: encoder.encode(JSON.stringify(manifest, null, 2)),
      contentType: 'application/manifest+json',
      cacheControl: '60',
    },
    {
      path: `${bucketPrefix}/brand.json`,
      body: encoder.encode(JSON.stringify(brandJson, null, 2)),
      contentType: 'application/json',
      cacheControl: '60',
    },
  )

  for (const item of uploads) {
    const { error: uploadErr } = await adminClient.storage
      .from('brand')
      .upload(item.path, item.body, {
        contentType: item.contentType,
        cacheControl: item.cacheControl,
        upsert: true,
      })

    if (uploadErr) {
      return jsonResponse(500, {
        error: 'storage_upload_failed',
        message: `Failed uploading ${item.path}: ${uploadErr.message}`,
      })
    }
  }

  const { error: markErr } = await adminClient.rpc(
    'admin_mark_brand_files_built',
    {
      p_clinic_id: clinic.id,
      p_seq: clinic.last_seq,
      p_version: nextVersion,
    },
  )

  if (markErr) {
    return jsonResponse(500, {
      error: 'clinic_mark_failed',
      message: markErr.message,
    })
  }

  return jsonResponse(200, {
    brand: brandJson,
    manifestUrl: `${publicBase}/manifest.webmanifest`,
    brandJsonUrl: `${publicBase}/brand.json`,
  })
})
