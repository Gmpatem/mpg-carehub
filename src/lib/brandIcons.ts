export interface DrawHospitalIconsInput {
  name: string
  shortName?: string | null
  mainHex: string
  whiteHex: string
  logoDataUrl?: string | null
}

export interface RenderedHospitalIcons {
  icon192: Uint8Array
  icon512: Uint8Array
  iconMaskable512: Uint8Array
}

const SMALL_CONNECTOR_WORDS = new Set([
  'of',
  'the',
  'and',
  'for',
  'in',
  'to',
  'at',
  'by',
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'et',
  'en',
  'au',
  'aux',
  'd',
  'l',
])

function normalizeConnectorToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function deriveHospitalInitials(
  name: string,
  shortName?: string | null,
): string {
  const source = (shortName?.trim() || name.trim())
    .replace(/['’]/g, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
  const rawWords = source.split(/[\s-]+/).filter(Boolean)
  const significant = rawWords.filter(
    (word) => !SMALL_CONNECTOR_WORDS.has(normalizeConnectorToken(word)),
  )
  const words = significant.length > 0 ? significant : rawWords

  if (words.length >= 2) {
    const first = Array.from(words[0])[0] ?? ''
    const second = Array.from(words[1])[0] ?? ''
    return `${first}${second}`.toLocaleUpperCase('fr')
  }
  if (words.length === 1) {
    const first = Array.from(words[0])[0] ?? ''
    return first.toLocaleUpperCase('fr')
  }
  return 'M'
}

export function canUseLogoInIcon(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= height * 2
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () =>
      reject(new Error('Could not decode hospital logo image'))
    img.src = src
  })
}

async function renderSingleIconPng(
  size: number,
  logoBoxRatio: number,
  options: DrawHospitalIconsInput,
  loadedLogo: HTMLImageElement | null,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('2D canvas context unavailable')
  }

  const useLogo =
    loadedLogo !== null &&
    canUseLogoInIcon(loadedLogo.naturalWidth, loadedLogo.naturalHeight)

  if (useLogo && loadedLogo) {
    ctx.fillStyle = options.whiteHex
    ctx.fillRect(0, 0, size, size)

    const maxBox = size * logoBoxRatio
    const scale = Math.min(
      maxBox / loadedLogo.naturalWidth,
      maxBox / loadedLogo.naturalHeight,
    )
    const drawW = Math.max(1, Math.round(loadedLogo.naturalWidth * scale))
    const drawH = Math.max(1, Math.round(loadedLogo.naturalHeight * scale))
    const x = Math.round((size - drawW) / 2)
    const y = Math.round((size - drawH) / 2)
    ctx.drawImage(loadedLogo, x, y, drawW, drawH)
  } else {
    ctx.fillStyle = options.mainHex
    ctx.fillRect(0, 0, size, size)

    const initials = deriveHospitalInitials(options.name, options.shortName)
    ctx.fillStyle = options.whiteHex
    ctx.font = `700 ${Math.round(size * 0.4)}px "Public Sans", "Segoe UI", system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(initials, size / 2, size / 2 + Math.round(size * 0.02))
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((out) => {
      if (out) resolve(out)
      else reject(new Error('Failed to encode PNG icon'))
    }, 'image/png')
  })

  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * Shared icon renderer used both in the Admin browser (on Settings save)
 * and inside Playwright Chromium during hospital setup scripts.
 */
export async function renderHospitalBrandIcons(
  options: DrawHospitalIconsInput,
): Promise<RenderedHospitalIcons> {
  const loadedLogo = options.logoDataUrl
    ? await loadImageElement(options.logoDataUrl)
    : null

  const [icon192, icon512, iconMaskable512] = await Promise.all([
    renderSingleIconPng(192, 0.8, options, loadedLogo),
    renderSingleIconPng(512, 0.8, options, loadedLogo),
    renderSingleIconPng(512, 0.56, options, loadedLogo),
  ])

  return { icon192, icon512, iconMaskable512 }
}
