import { expect, test } from '@playwright/test'

test.use({
  viewport: { width: 1366, height: 700 },
  reducedMotion: 'reduce',
})

test('gallery and app shell match baseline screenshots', async ({ page }) => {
  await page.goto('/gallery')
  await expect(
    page.getByRole('heading', { name: 'Design system gallery' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible()
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('gallery-en.png', { fullPage: true })
  }

  await page.getByRole('radio', { name: 'Français' }).click()
  await expect(
    page.getByRole('heading', { name: 'Galerie du système de design' }),
  ).toBeVisible()
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('gallery-fr.png', { fullPage: true })
  }

  await page.getByRole('radio', { name: 'English' }).click()
  await page.goto('/h/palm-valley/')
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('shell-palm-valley-en.png')
  }

  await page.getByRole('radio', { name: 'Français' }).click()
  await expect(page.getByRole('heading', { name: 'Caisse' })).toBeVisible()
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('shell-palm-valley-fr-1366.png')
  }

  await page.setViewportSize({ width: 1024, height: 700 })
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('shell-palm-valley-fr-1024.png')
  }

  await page.setViewportSize({ width: 768, height: 700 })
  if (process.env.CI) {
    await expect(page).toHaveScreenshot('shell-palm-valley-fr-768.png')
  }
})
