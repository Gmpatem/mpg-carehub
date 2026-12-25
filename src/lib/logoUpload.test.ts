import { describe, expect, it } from 'vitest'
import { processHospitalLogoFile } from '@/lib/logoUpload'

const VALID_1X1_PNG_BYTES = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

describe('processHospitalLogoFile (Stage 3 Step 4)', () => {
  it('inspects real file bytes and rejects disguised non-PNG/JPG files', async () => {
    const fakeSvg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'],
      'logo.png',
      { type: 'image/png' },
    )
    const result = await processHospitalLogoFile(fakeSvg)
    expect(result).toEqual({ ok: false, error: 'invalid_format' })
  })

  it('shrinks oversized logos to at most 400 px wide and 50 KB', async () => {
    const file = new File([VALID_1X1_PNG_BYTES], 'logo.png', {
      type: 'image/png',
    })
    const result = await processHospitalLogoFile(file, {
      decodeImage: async () => ({
        width: 1000,
        height: 500,
        renderToDataUrl: ({ width, height, mime, quality }) => {
          expect(width).toBeLessThanOrEqual(400)
          expect(height).toBeLessThanOrEqual(200)
          if (mime === 'image/png') {
            return {
              dataUrl: `data:image/png;base64,${'A'.repeat(80000)}`,
              byteLength: 60000,
            }
          }
          expect(mime).toBe('image/jpeg')
          if ((quality ?? 1) > 0.75) {
            return {
              dataUrl: `data:image/jpeg;base64,${'A'.repeat(72000)}`,
              byteLength: 54000,
            }
          }
          return {
            dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
            byteLength: 1024,
          }
        },
      }),
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.width).toBe(400)
      expect(result.height).toBe(200)
      expect(result.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true)
      expect(
        result.iconSourceDataUrl.startsWith('data:image/png;base64,'),
      ).toBe(true)
    }
  })

  it('returns too_detailed when no compression step fits under 50 KB', async () => {
    const file = new File([VALID_1X1_PNG_BYTES], 'dense.png', {
      type: 'image/png',
    })
    const result = await processHospitalLogoFile(file, {
      decodeImage: async () => ({
        width: 400,
        height: 400,
        renderToDataUrl: () => ({
          dataUrl: `data:image/jpeg;base64,${'A'.repeat(80000)}`,
          byteLength: 60000,
        }),
      }),
    })
    expect(result).toEqual({ ok: false, error: 'too_detailed' })
  })
})
