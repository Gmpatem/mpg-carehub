import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  expect,
  test,
  type Browser,
  type Page,
} from './helpers/artifactTest.js'
import { seedPharmacyHospital } from './helpers/pharmacySeed.js'
import {
  completeBrowserOnboarding,
  deleteE2eHospital,
  dispatchPageScan,
  type E2eHospitalResult,
} from './helpers/supabaseE2e.js'

/**
 * Walks through every state of the 14 approved pharmacy pictures and photographs
 * it at 1600 × 900. The pictures go to docs/review/pharmacy-look only when asked
 * for: PICTURES=1 pnpm exec playwright test pharmacy-look-pictures
 */
const DIR = path.resolve(
  process.env.PICTURES
    ? 'docs/review/pharmacy-look'
    : 'test-results/pharmacy-look-pictures',
)
mkdirSync(DIR, { recursive: true })

async function picture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(350)
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  )
  const wide = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(wide, `${name} is wider than the window`).toBeLessThanOrEqual(1)
  await page.screenshot({ path: path.join(DIR, `MPG-CareHub-${name}.png`) })
}

async function person(
  browser: Browser,
  hosp: E2eHospitalResult,
  username: string,
  computer: string,
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    timezoneId: 'Africa/Douala',
  })
  const page = await ctx.newPage()
  await completeBrowserOnboarding(page, {
    code: hosp.code,
    username,
    password: hosp.staff.find((s) => s.username === username)!.password,
    pin: '1234',
    computerName: computer,
  })
  return page
}

const openRow = async (page: Page, name: string) => {
  await page.getByRole('option').filter({ hasText: name }).first().click()
  await expect(
    page
      .getByRole('heading', { name, level: 3 })
      .or(page.getByRole('heading', { name }))
      .first(),
  ).toBeVisible()
}

const NOTE =
  'Paracetamol stock is low. Check cartons on Shelf B.\nOne box of Amoxicillin was removed because it was damaged.'

test.describe('Every state of the approved pharmacy pictures', () => {
  test.setTimeout(240_000)

  test('Waiting for drugs and Add drugs', async ({ browser }) => {
    const { hosp } = await seedPharmacyHospital('add')
    try {
      const page = await person(browser, hosp, 'pharmacist1', 'Pharmacy 1')
      await expect(page.getByRole('option').first()).toBeVisible({
        timeout: 20_000,
      })
      await openRow(page, 'Marie Tchoumi')
      for (const [code, times] of [
        ['6001234567892', 10],
        ['6001234567908', 6],
        ['6001234567939', 2],
      ] as const) {
        for (let at = 0; at < times; at += 1) {
          await dispatchPageScan(page, { code })
          // The same code within half a second counts as one scan.
          await page.waitForTimeout(550)
        }
      }
      await expect(page.getByText('Complete', { exact: true })).toHaveCount(3)
      await picture(page, 'Pharmacy-Add-Drugs-Workspace-V2')

      const popup = page.getByRole('dialog')
      const addTwo = async () => {
        await page.getByRole('button', { name: 'Add drugs' }).click()
        await expect(popup).toBeVisible()
        await expect(popup.getByRole('row')).not.toHaveCount(0)
      }
      const choose = async () => {
        for (const [name, count] of [
          ['Examination gloves', '6'],
          ['Syringe 5 ml', '3'],
        ] as const) {
          await popup.getByRole('button', { name: `Add ${name}` }).click()
          await popup
            .getByRole('textbox', { name: new RegExp(`${name}`) })
            .fill(count)
        }
      }
      await addTwo()
      await picture(page, 'Pharmacy-Add-Drugs-Browse-Modal')
      await choose()
      await popup
        .getByRole('combobox', { name: /Search name/ })
        .or(popup.getByPlaceholder(/Search name/))
        .first()
        .focus()
      await picture(page, 'Pharmacy-Add-Drugs-Bill-Modal')
      await popup.getByRole('button', { name: 'Add to bill' }).click()
      await expect(popup).toBeHidden()
      await expect(page.getByText('5 items to give')).toBeVisible()
      await picture(page, 'Pharmacy-Add-Drugs-Bill-Updated')

      await openRow(page, 'Daniel Meka')
      await addTwo()
      await choose()
      await picture(page, 'Pharmacy-Add-Drugs-Admitted-Modal')
      await popup.getByRole('button', { name: 'Add to dispense' }).click()
      await expect(popup).toBeHidden()
      await picture(page, 'Pharmacy-Add-Drugs-Staged-Dispensing')

      await openRow(page, 'Unknown patient')
      await addTwo()
      await choose()
      await picture(page, 'Pharmacy-Add-Drugs-Emergency-Modal')
      await page.keyboard.press('Escape')

      // Pages without a picture, in the same look.
      await page.getByRole('tab', { name: /From the store/ }).click()
      await expect(
        page.getByRole('button', { name: 'All arrived' }),
      ).toBeVisible()
      await picture(page, 'Pharmacy-From-the-Store')
      await page.getByRole('option').filter({ hasText: 'Amoxicillin' }).click()
      await picture(page, 'Pharmacy-Request-to-the-Store')
      await page.getByRole('button', { name: 'Emergency', exact: true }).click()
      await picture(page, 'Pharmacy-Emergency')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Ask the store' }).click()
      await expect(page.getByText('This request')).toBeVisible()
      await picture(page, 'Pharmacy-Ask-the-Store')
      await page.getByRole('button', { name: 'Back to the list' }).click()
      await expect(
        page.getByRole('button', { name: 'Ask the store' }),
      ).toBeVisible()
      await page.keyboard.press('F2')
      await expect(page.getByText('Who is it for?')).toBeVisible()
      await dispatchPageScan(page, { code: '6001234567892' })
      await expect(page.getByText('Paracetamol 500 mg').first()).toBeVisible()
      await picture(page, 'Pharmacy-New-List')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Close shift and the handover', async ({ browser }) => {
    const { hosp } = await seedPharmacyHospital('shift')
    try {
      const page = await person(browser, hosp, 'pharmacist1', 'Pharmacy 1')
      const next = await person(browser, hosp, 'pharmacist2', 'Pharmacy 2')
      await expect(next.getByRole('option').first()).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByRole('option').first()).toBeVisible({
        timeout: 20_000,
      })
      await page.getByRole('link', { name: /Close shift/ }).click()
      await page.getByLabel('Handover note (optional)').fill(NOTE)
      await picture(page, 'Pharmacy-Close-Shift-Workspace-V1')
      await page.getByRole('button', { name: 'View report' }).click()
      await picture(page, 'Pharmacy-Close-Shift-Report-Preview')
      await page.getByRole('button', { name: 'Done' }).click()

      await page.context().setOffline(true)
      await page
        .getByRole('button', { name: 'Close shift & hand over' })
        .click()
      await expect(page.getByText('Pending sync')).toBeVisible()
      await picture(page, 'Pharmacy-Close-Shift-Offline')
      await page.context().setOffline(false)
      await expect(page.getByText('Available to next shift')).toBeVisible({
        timeout: 40_000,
      })
      await picture(page, 'Pharmacy-Close-Shift-Completed')

      await expect(
        next.getByRole('button', { name: 'View handover' }),
      ).toBeVisible({ timeout: 40_000 })
      await next.getByRole('button', { name: 'View handover' }).click()
      await picture(next, 'Pharmacy-Close-Shift-Incoming-Handover')
      await next.getByRole('button', { name: 'Continue to pharmacy' }).click()
      await expect(
        next.getByRole('button', { name: 'View handover' }),
      ).toBeHidden()
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })
})
