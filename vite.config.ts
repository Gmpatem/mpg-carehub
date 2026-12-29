import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { resolveBrandFilesBaseUrl } from './src/config/brandUrl.ts'

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const brandFilesBaseUrl = resolveBrandFilesBaseUrl({
    explicitBrandUrl:
      process.env.VITE_BRAND_FILES_URL || env.VITE_BRAND_FILES_URL,
    supabaseUrl: process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL,
  })
  const escapedBrandPrefix = brandFilesBaseUrl.startsWith('/')
    ? brandFilesBaseUrl.slice(1)
    : null

  return {
    plugins: [
      {
        name: 'inject-brand-base-url',
        transformIndexHtml(html) {
          return html.replace(
            '__BRAND_FILES_BASE_URL__',
            JSON.stringify(brandFilesBaseUrl),
          )
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: null,
        manifest: false,
        workbox: {
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,ttf}'],
          globIgnores: escapedBrandPrefix ? [`${escapedBrandPrefix}/**`] : [],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: escapedBrandPrefix
            ? [new RegExp(`^/${escapeRegex(escapedBrandPrefix)}/`)]
            : [],
          runtimeCaching: [
            {
              urlPattern: /\/wasm\/zxing_reader\.wasm$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'barcode-reader-wasm',
                expiration: {
                  maxEntries: 4,
                },
                plugins: [
                  {
                    cacheWillUpdate: async ({ response }) => {
                      if (!response || !response.ok) return null
                      const contentType =
                        response.headers.get('content-type') ?? ''
                      if (contentType.includes('text/html')) return null
                      return response
                    },
                  },
                ],
              },
            },
            {
              urlPattern: brandFilesBaseUrl.startsWith('/')
                ? new RegExp(
                    `^https?://[^/]+${escapeRegex(brandFilesBaseUrl)}/`,
                  )
                : new RegExp(`^${escapeRegex(brandFilesBaseUrl)}/`),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'hospital-brand-files',
                expiration: {
                  maxEntries: 30,
                },
                plugins: [
                  {
                    cacheWillUpdate: async ({ response }) => {
                      if (!response || !response.ok) return null
                      const contentType =
                        response.headers.get('content-type') ?? ''
                      if (contentType.includes('text/html')) return null
                      return response
                    },
                  },
                ],
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    build: {
      target: 'chrome111',
    },
  }
})
