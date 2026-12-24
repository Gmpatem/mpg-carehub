import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['brand/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/brand\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/brand/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'hospital-brand-files',
              expiration: {
                maxEntries: 30,
              },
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
})
