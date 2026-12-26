import { hasValidGs1CheckDigit } from '@/lib/gs1'

export const CAMERA_BARCODE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'itf',
  'data_matrix',
  'qr_code',
] as const

export type CameraBarcodeFormat = (typeof CAMERA_BARCODE_FORMATS)[number]

export const ZXING_WASM_URL = '/wasm/zxing_reader.wasm'

/**
 * Expands an 8-digit UPC-E string (number system + 6 data digits + check digit)
 * or 6-digit UPC-E string into its 12-digit UPC-A form.
 * Leaves inputs that do not match UPC-E untouched.
 */
export function expandUpcEToUpcA(raw: string): string {
  const digits = raw.trim()
  let ns = '0'
  let body = ''
  let check = ''

  if (/^[01]\d{7}$/.test(digits)) {
    ns = digits[0]
    body = digits.slice(1, 7)
    check = digits[7]
  } else if (/^\d{6}$/.test(digits)) {
    body = digits
  } else {
    return digits
  }

  const [d1, d2, d3, d4, d5, d6] = body.split('')
  let manufacturer: string
  let item: string
  if (d6 === '0' || d6 === '1' || d6 === '2') {
    manufacturer = `${d1}${d2}${d6}00`
    item = `00${d3}${d4}${d5}`
  } else if (d6 === '3') {
    manufacturer = `${d1}${d2}${d3}00`
    item = `000${d4}${d5}`
  } else if (d6 === '4') {
    manufacturer = `${d1}${d2}${d3}${d4}0`
    item = `0000${d5}`
  } else {
    manufacturer = `${d1}${d2}${d3}${d4}${d5}`
    item = `0000${d6}`
  }

  const base11 = `${ns}${manufacturer}${item}`
  if (check) {
    return `${base11}${check}`
  }
  // Compute UPC-A check digit when input was 6 digits
  let sum = 0
  for (let i = base11.length - 1, pos = 1; i >= 0; i -= 1, pos += 1) {
    const n = Number(base11[i])
    sum += pos % 2 === 1 ? n * 3 : n
  }
  const computedCheck = (10 - (sum % 10)) % 10
  return `${base11}${computedCheck}`
}

export interface NormalizedCameraDetection {
  accept: boolean
  is2d: boolean
  code: string
}

/**
 * Normalizes and validates one raw barcode detection from barcode-detector/ponyfill:
 * - ITF is accepted only with 14 digits and a valid GS1 check digit.
 * - UPC-E is expanded to its 12-digit UPC-A form first.
 * - GS1 separator character 29 is preserved untouched.
 */
export function normalizeCameraBarcodeResult(
  format: string,
  rawValue: string,
): NormalizedCameraDetection {
  const fmt = format.toLowerCase()
  const is2d = fmt === 'data_matrix' || fmt === 'qr_code'

  if (!rawValue) {
    return { accept: false, is2d, code: '' }
  }

  if (fmt === 'itf') {
    const clean = rawValue.trim()
    if (!/^\d{14}$/.test(clean) || !hasValidGs1CheckDigit(clean)) {
      return { accept: false, is2d: false, code: '' }
    }
    return { accept: true, is2d: false, code: clean }
  }

  if (fmt === 'upc_e') {
    const expanded = expandUpcEToUpcA(rawValue)
    return { accept: /^\d{12}$/.test(expanded), is2d: false, code: expanded }
  }

  return { accept: true, is2d, code: rawValue }
}

/**
 * Requires two consecutive matching frames for ordinary 1D barcodes.
 * 2D codes (DataMatrix / QR) are accepted immediately.
 */
export class TwoFrameConfirmer {
  private lastCode: string | null = null

  reset(): void {
    this.lastCode = null
  }

  observe(detection: NormalizedCameraDetection): string | null {
    if (!detection.accept || !detection.code) return null
    if (detection.is2d) {
      this.lastCode = null
      return detection.code
    }
    if (this.lastCode === detection.code) {
      this.lastCode = null
      return detection.code
    }
    this.lastCode = detection.code
    return null
  }
}

export interface CameraBarcodeDetectorLike {
  detect(
    source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap | Blob,
  ): Promise<Array<{ format: string; rawValue: string }>>
}

let detectorPromise: Promise<CameraBarcodeDetectorLike> | null = null

/**
 * Lazy-loads barcode-detector/ponyfill and zxing_reader.wasm from our own origin only.
 * Never makes any request to an external CDN.
 */
export async function loadCameraBarcodeDetector(): Promise<CameraBarcodeDetectorLike> {
  if (detectorPromise) return detectorPromise
  detectorPromise = (async () => {
    const mod = await import('barcode-detector/ponyfill')
    mod.prepareZXingModule({
      overrides: {
        locateFile: (filePath: string, prefix: string) => {
          if (filePath.endsWith('.wasm')) {
            return ZXING_WASM_URL
          }
          return `${prefix}${filePath}`
        },
      },
    })
    return new mod.BarcodeDetector({
      formats: [...CAMERA_BARCODE_FORMATS],
    }) as unknown as CameraBarcodeDetectorLike
  })().catch((err) => {
    detectorPromise = null
    throw err
  })
  return detectorPromise
}

/**
 * Silently downloads zxing_reader.wasm into the Service Worker runtime cache
 * after a device is set up as "Phone for the store".
 */
export async function prefetchCameraReaderWasm(): Promise<void> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return
  try {
    await fetch(ZXING_WASM_URL, { credentials: 'same-origin' })
  } catch {
    // Offline or unavailable — will try again when camera opens.
  }
}
