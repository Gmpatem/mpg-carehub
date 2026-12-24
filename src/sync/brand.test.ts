import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveBrandFilesBaseUrl } from '@/config/hospital'
import { loadHospitalBrand, syncFaviconLink } from '@/sync/brand'

describe('Stage 2b Step 8: Supabase brand files, 400 not_found handling, and favicon', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.head.innerHTML = ''
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('derives brand base URL from Supabase URL when VITE_BRAND_FILES_URL is omitted', () => {
    expect(
      resolveBrandFilesBaseUrl({
        supabaseUrl: 'http://127.0.0.1:54321/',
      }),
    ).toBe('http://127.0.0.1:54321/storage/v1/object/public/brand')
    expect(
      resolveBrandFilesBaseUrl({
        explicitBrandUrl: 'https://cdn.example.org/brand/',
        supabaseUrl: 'http://127.0.0.1:54321',
      }),
    ).toBe('https://cdn.example.org/brand')
  })

  it('treats Supabase Storage 400 with not_found body as not_found, and other 400/500 responses as connection_error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('missing-clinic')) {
          return new Response(
            JSON.stringify({
              statusCode: '404',
              error: 'not_found',
              message: 'Object not found',
            }),
            {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }
        return new Response(
          JSON.stringify({ error: 'internal_storage_error' }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }),
    )

    expect(await loadHospitalBrand('missing-clinic')).toEqual({
      status: 'not_found',
    })
    expect(await loadHospitalBrand('broken-clinic')).toEqual({
      status: 'connection_error',
    })
  })

  it('keeps cached hospital branding offline on 400/500 and syncs browser tab icon from icon192', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            code: 'saint-marc',
            name: 'Saint Marc Clinic',
            shortName: 'Saint Marc',
            colour: 'blue',
            icon192:
              'http://127.0.0.1:54321/storage/v1/object/public/brand/saint-marc/icon-192-a1b2.png',
            logo: null,
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }),
    )

    const loaded = await loadHospitalBrand('saint-marc')
    expect(loaded.status).toBe('ok')
    if (loaded.status === 'ok') {
      expect(loaded.brand.icon192).toBe(
        'http://127.0.0.1:54321/storage/v1/object/public/brand/saint-marc/icon-192-a1b2.png',
      )
    }

    const iconLink =
      document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    expect(iconLink?.getAttribute('href')).toBe(
      'http://127.0.0.1:54321/storage/v1/object/public/brand/saint-marc/icon-192-a1b2.png',
    )

    // Subsequent 400 not_found or 500 keeps cached brand when already known on this computer
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'not_found' }), { status: 400 }),
      ),
    )
    const fallback = await loadHospitalBrand('saint-marc')
    expect(fallback.status).toBe('ok')

    syncFaviconLink(null)
    expect(document.head.querySelector('link[rel="icon"]')).toBeNull()
  })
})
