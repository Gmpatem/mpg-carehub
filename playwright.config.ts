import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report/html', open: 'never' }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
    trace: {
      mode: 'on-first-retry',
      screenshots: false,
      snapshots: true,
      sources: false,
    },
    // A button that is not there fails at once, with a picture of the page.
    actionTimeout: 15_000,
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `pnpm exec vite preview --port ${new URL(process.env.E2E_BASE_URL ?? 'http://localhost:4173').port} --strictPort`,
    url: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
