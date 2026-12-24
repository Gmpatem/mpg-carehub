import { existsSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

test.use({
  viewport: { width: 1366, height: 700 },
  reducedMotion: 'reduce',
})

const snapshotDir = path.join(
  import.meta.dirname,
  'screenshots.spec.ts-snapshots',
)
const shouldCompareSnapshots =
  Boolean(process.env.CI) &&
  (existsSync(snapshotDir) || process.env.UPDATE_SCREENSHOTS === '1')

test('gallery and app shell match baseline screenshots', async ({ page }) => {
  await page.goto('/gallery')
  await expect(
    page.getByRole('heading', { name: 'Design system gallery' }),
  ).toBeVisible()
  if (shouldCompareSnapshots) {
    await expect(page).toHaveScreenshot('gallery-en.png', { fullPage: true })
  }

  await page.getByRole('radio', { name: 'Français' }).click()
  await expect(
    page.getByRole('heading', { name: 'Galerie du système de design' }),
  ).toBeVisible()
  if (shouldCompareSnapshots) {
    await expect(page).toHaveScreenshot('gallery-fr.png', { fullPage: true })
  }

  await page.getByRole('radio', { name: 'English' }).click()
  await page.goto('/h/palm-valley/')
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
  if (shouldCompareSnapshots) {
    await expect(page).toHaveScreenshot('shell-palm-valley-en.png')
  }
})
