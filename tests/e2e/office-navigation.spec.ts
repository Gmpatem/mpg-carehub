import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  openSettings,
  typePin,
} from './helpers/supabaseE2e.js'

for (const role of ['admin', 'treasurer', 'accountant']) {
  test(`${role}: all menu groups toggle, including the active Administration group, and remember the choice`, async ({
    browser,
  }) => {
    test.setTimeout(90000)
    const hospital = await createE2eHospital({
      code: `nav-${randomUUID().slice(0, 8)}`,
      name: 'Cedar Navigation Test Hospital',
      shortName: 'Cedar Navigation',
      staffSpecs: [
        {
          username: 'office',
          full_name: 'Test Office Staff',
          roles: [role],
          must_change_password: false,
        },
      ],
    })
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    try {
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await completeBrowserOnboarding(page, {
        code: hospital.code,
        username: 'office',
        password: hospital.staff[0]!.password,
        pin: '1829',
      })
      await openSettings(page, 'Staff')
      const menu = page.getByRole('navigation')
      const admin = menu.getByRole('button', {
        name: 'Administration',
        exact: true,
      })
      await expect(admin).toHaveAttribute('aria-expanded', 'true')
      await admin.click()
      await expect(admin).toHaveAttribute('aria-expanded', 'false')
      await expect(
        menu.getByRole('link', { name: 'Staff', exact: true }),
      ).toHaveCount(0)
      await expect(page).toHaveURL(/settings\/staff/)
      for (const name of [
        'Cash and money',
        role === 'treasurer' ? 'Control' : 'Stock and control',
      ]) {
        const group = menu.getByRole('button', { name, exact: true })
        const original = await group.getAttribute('aria-expanded')
        await group.click()
        await expect(group).toHaveAttribute(
          'aria-expanded',
          original === 'true' ? 'false' : 'true',
        )
        await group.press('Enter')
        await expect(group).toHaveAttribute('aria-expanded', original!)
      }
      await page.reload()
      await page.getByRole('button', { name: /^Test Office Staff/ }).click()
      await typePin(page, '1829')
      await expect(admin).toHaveAttribute('aria-expanded', 'false')
      await admin.press('Space')
      await expect(admin).toHaveAttribute('aria-expanded', 'true')
      await expect(
        menu.getByRole('link', { name: 'Staff', exact: true }),
      ).toHaveAttribute('aria-current', 'page')
      mkdirSync('test-results/office-navigation', { recursive: true })
      await menu
        .getByRole('link', { name: 'Staff', exact: true })
        .scrollIntoViewIfNeeded()
      await page.screenshot({
        path: `test-results/office-navigation/${role}-expanded.png`,
        animations: 'disabled',
      })
      expect(errors).toEqual([])
    } finally {
      await context.close()
      await deleteE2eHospital(hospital.code)
    }
  })
}
