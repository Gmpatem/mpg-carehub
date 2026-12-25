import { BRAND_SURFACE_HEX } from '@/config/brand'

const MAX_LOGO_WIDTH = 400
const MAX_LOGO_BYTES = 50 * 1024
const MAX_LOGO_DATA_URL_LENGTH = 72000

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]

export type LogoProcessResult =
  | {
      ok: true
      dataUrl: string
      iconSourceDataUrl: string
      width: number
      height: number
    }
  | {
      ok: false
      error: 'invalid_format' | 'too_detailed'
    }

export interface DecodedLogoAdapter {
  width: number
  height: number
  renderToDataUrl: (params: {
    width: number
    height: number
    mime: 'image/png' | 'image/jpeg'
    quality?: number
  }) => { dataUrl: string; byteLength: number }
}

export interface ProcessLogoOptions {
  decodeImage?: (
    originalDataUrl: string,
    mime: 'image/png' | 'image/jpeg',
  ) => Promise<DecodedLogoAdapter>
}

export function detectImageMimeFromBytes(
  bytes: Uint8Array,
): 'image/png' | 'image/jpeg' | null {
  if (bytes.length >= 24) {
    let isPng = true
    for (let i = 0; i < PNG_MAGIC.length; i += 1) {
      if (bytes[i] !== PNG_MAGIC[i]) {
        isPng = false
        break
      }
    }
    if (
      isPng &&
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52
    ) {
      return 'image/png'
    }
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === JPEG_MAGIC[0] &&
    bytes[1] === JPEG_MAGIC[1] &&
    bytes[2] === JPEG_MAGIC[2]
  ) {
    return 'image/jpeg'
  }

  return null
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 8192
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function estimateDataUrlByteLength(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx === -1) return dataUrl.length
  const b64 = dataUrl.slice(commaIdx + 1)
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.floor((b64.length * 3) / 4) - padding
}

async function defaultDecodeImage(
  originalDataUrl: string,
): Promise<DecodedLogoAdapter> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Could not decode image'))
    el.src = originalDataUrl
  })
  const naturalWidth = img.naturalWidth
  const naturalHeight = img.naturalHeight
  if (!naturalWidth || !naturalHeight) {
    throw new Error('Image has zero dimensions')
  }

  return {
    width: naturalWidth,
    height: naturalHeight,
    renderToDataUrl: ({ width, height, mime, quality }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable')
      }
      // Fill transparent pixels with pure white as DESIGN.md requires
      ctx.fillStyle = BRAND_SURFACE_HEX
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(img, 0, 0, width, height)
      const dataUrl = canvas.toDataURL(mime, quality)
      return {
        dataUrl,
        byteLength: estimateDataUrlByteLength(dataUrl),
      }
    },
  }
}

export async function processHospitalLogoFile(
  file: File,
  options: ProcessLogoOptions = {},
): Promise<LogoProcessResult> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return { ok: false, error: 'invalid_format' }
  }

  const realMime = detectImageMimeFromBytes(bytes)
  if (!realMime) {
    return { ok: false, error: 'invalid_format' }
  }

  const iconSourceDataUrl = `data:${realMime};base64,${bytesToBase64(bytes)}`

  let decoded: DecodedLogoAdapter
  try {
    decoded = options.decodeImage
      ? await options.decodeImage(iconSourceDataUrl, realMime)
      : await defaultDecodeImage(iconSourceDataUrl)
  } catch {
    return { ok: false, error: 'invalid_format' }
  }

  if (decoded.width <= 0 || decoded.height <= 0) {
    return { ok: false, error: 'invalid_format' }
  }

  const targetWidth = Math.min(MAX_LOGO_WIDTH, decoded.width)
  const targetHeight = Math.max(
    1,
    Math.round((decoded.height * targetWidth) / decoded.width),
  )

  const pngAttempt = decoded.renderToDataUrl({
    width: targetWidth,
    height: targetHeight,
    mime: 'image/png',
  })
  if (
    pngAttempt.byteLength <= MAX_LOGO_BYTES &&
    pngAttempt.dataUrl.length <= MAX_LOGO_DATA_URL_LENGTH
  ) {
    return {
      ok: true,
      dataUrl: pngAttempt.dataUrl,
      iconSourceDataUrl,
      width: targetWidth,
      height: targetHeight,
    }
  }

  const qualities = [0.92, 0.85, 0.78, 0.7, 0.6, 0.5, 0.4]
  for (const quality of qualities) {
    const jpgAttempt = decoded.renderToDataUrl({
      width: targetWidth,
      height: targetHeight,
      mime: 'image/jpeg',
      quality,
    })
    if (
      jpgAttempt.byteLength <= MAX_LOGO_BYTES &&
      jpgAttempt.dataUrl.length <= MAX_LOGO_DATA_URL_LENGTH
    ) {
      return {
        ok: true,
        dataUrl: jpgAttempt.dataUrl,
        iconSourceDataUrl,
        width: targetWidth,
        height: targetHeight,
      }
    }
  }

  return { ok: false, error: 'too_detailed' }
}
