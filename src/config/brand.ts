export const brandColours = [
  'teal',
  'blue',
  'green',
  'purple',
  'plum',
  'slate',
] as const

export type BrandColour = (typeof brandColours)[number]

export const BRAND = {
  productName: 'MPG Care Hub',
  themeColor: '#0b6e6e',
  defaultColour: 'teal' as BrandColour,
} as const

export function resolveBrandColour(code?: string | null): BrandColour {
  if (code && (brandColours as readonly string[]).includes(code)) {
    return code as BrandColour
  }
  return BRAND.defaultColour
}

export function applyBrandColour(code?: string | null): BrandColour {
  const resolved = resolveBrandColour(code)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-brand', resolved)
    const computedMain = getComputedStyle(document.documentElement)
      .getPropertyValue('--main')
      .trim()
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', computedMain || BRAND.themeColor)
    }
  }
  return resolved
}
