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

export function deriveHospitalInitials(
  name: string,
  shortName?: string | null,
): string {
  const source = (shortName?.trim() || name.trim()).replace(
    /[^a-zA-Z0-9\s-]/g,
    ' ',
  )
  const words = source.split(/[\s-]+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase()
  }
  return 'MC'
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
  paddingRatio: number,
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

  if (
    loadedLogo &&
    loadedLogo.naturalWidth > 0 &&
    loadedLogo.naturalHeight > 0
  ) {
    ctx.fillStyle = options.whiteHex
    ctx.fillRect(0, 0, size, size)

    const maxBox = size * (1 - paddingRatio * 2)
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
    const fontScale = paddingRatio >= 0.18 ? 0.34 : 0.42
    ctx.fillStyle = options.whiteHex
    ctx.font = `700 ${Math.round(size * fontScale)}px "Public Sans", "Segoe UI", system-ui, sans-serif`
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
    renderSingleIconPng(192, 0.1, options, loadedLogo),
    renderSingleIconPng(512, 0.1, options, loadedLogo),
    renderSingleIconPng(512, 0.2, options, loadedLogo),
  ])

  return { icon192, icon512, iconMaskable512 }
}
