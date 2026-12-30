import { expect, test } from './helpers/artifactTest.js'
import {
  chooseLanguage,
  completeBrowserOnboarding,
  createE2eHospital,
  createSolidPngDataUrl,
  deleteE2eHospital,
} from './helpers/supabaseE2e.js'

test.use({
  viewport: { width: 1366, height: 700 },
  reducedMotion: 'reduce',
})

test('gallery and app shell match baseline screenshots', async ({ page }) => {
  const code = `snap-pv-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Palm Valley Hospital',
    shortName: 'Palm Valley',
    colour: 'blue',
    logoDataUrl: createSolidPngDataUrl(200, 100, [31, 95, 168]),
    staffSpecs: [
      {
        username: 'grace',
        full_name: 'Grace Ndi',
        roles: ['cashier', 'pharmacist', 'storekeeper', 'admin'],
        must_change_password: false,
      },
    ],
  })

  try {
    await page.goto('/gallery')
    await expect(
      page.getByRole('heading', { name: 'Design system gallery' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Saving…' })).toBeVisible()
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('gallery-en.png', {
        fullPage: true,
        maxDiffPixelRatio: 0.03,
      })
    }

    await page.getByRole('radio', { name: 'Français' }).click()
    await expect(
      page.getByRole('heading', { name: 'Galerie du système de design' }),
    ).toBeVisible()
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('gallery-fr.png', {
        fullPage: true,
        maxDiffPixelRatio: 0.03,
      })
    }

    await page.getByRole('radio', { name: 'English' }).click()
    await completeBrowserOnboarding(page, {
      code,
      username: hosp.staff[0].username,
      password: hosp.staff[0].password,
      pin: '1357',
      computerName: 'Cashier 1',
    })

    await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('shell-palm-valley-en.png', {
        maxDiffPixelRatio: 0.05,
      })
    }

    await chooseLanguage(page, 'Français')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: 'Caisse' })).toBeVisible()
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('shell-palm-valley-fr-1366.png', {
        maxDiffPixelRatio: 0.05,
      })
    }

    await page.setViewportSize({ width: 1024, height: 700 })
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('shell-palm-valley-fr-1024.png', {
        maxDiffPixelRatio: 0.05,
      })
    }

    await page.setViewportSize({ width: 768, height: 700 })
    if (process.env.CI) {
      await expect(page).toHaveScreenshot('shell-palm-valley-fr-768.png', {
        maxDiffPixelRatio: 0.05,
      })
    }
  } finally {
    await deleteE2eHospital(code)
  }
})
