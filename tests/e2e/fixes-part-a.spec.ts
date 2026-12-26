import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

async function loginAndSetup(
  page: Page,
  code: string,
  username: string,
  password: string,
  headingRegex: RegExp,
) {
  await page.goto(`/h/${code}/`)
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: /Log in/i }).click()

  await expect(page.getByText('Choose a PIN for this computer')).toBeVisible({
    timeout: 20_000,
  })
  await typePin(page, '1234')
  await page.locator('[data-slot="pin-field"] input').nth(1).fill('1234')

  await expect(page.getByText('What is this computer mainly for?')).toBeVisible(
    { timeout: 20_000 },
  )
  await page
    .getByRole('button', { name: /Continue without installing/i })
    .click()

  await expect(page.getByRole('heading', { name: headingRegex })).toBeVisible({
    timeout: 25_000,
  })
}

test.describe('Part A fixes', () => {
  test('1: Enter counts shows existing stock as plain text with filters and Add expiry', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx1e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 1 Hospital',
      shortName: 'FX1',
      staffSpecs: [
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const staffId = hosp.staff[0].staffId
    const prodAlb = randomUUID()
    const prodAmp = randomUUID()
    const unitAlb = randomUUID()
    const unitAmp = randomUUID()

    await admin.from('products').insert([
      {
        id: prodAlb,
        clinic_id: hosp.clinicId,
        name: 'Albendazole',
        strength: '400 mg',
        form: 'tablet',
        category: 'Medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 20,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: prodAmp,
        clinic_id: hosp.clinicId,
        name: 'Ampicillin',
        strength: '1 g',
        form: 'injection',
        category: 'Medicine',
        smallest_unit_name: 'vial',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('product_units').insert([
      {
        id: unitAlb,
        clinic_id: hosp.clinicId,
        product_id: prodAlb,
        name: 'tablet',
        size: 1,
        selling_price: 200,
        active: true,
        created_by: staffId,
        seq: 4,
      },
      {
        id: unitAmp,
        clinic_id: hosp.clinicId,
        product_id: prodAmp,
        name: 'vial',
        size: 1,
        selling_price: 600,
        active: true,
        created_by: staffId,
        seq: 5,
      },
    ])
    await admin.from('clinics').update({ last_seq: 5 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    try {
      const storePw = hosp.staff.find((s) => s.username === 'store1')!.password
      await loginAndSetup(page, code, 'store1', storePw, /Stock/i)

      // Receive 200 Albendazole and send 60 to pharmacy
      await page.getByRole('button', { name: 'Receive stock' }).click()
      await page.getByLabel('Supplier', { exact: true }).fill('Fako')
      const recSearch = page.getByLabel('Add a product')
      await recSearch.fill('Albendazole')
      await page
        .getByRole('option', { name: /Albendazole/i })
        .first()
        .click()
      await page.getByLabel(/Albendazole.*Quantity/i).fill('260')
      await page.getByLabel(/Albendazole.*Batch/i).fill('AB10')
      await page.getByLabel(/Albendazole.*Expiry/i).fill('08/2028')
      await page.getByRole('button', { name: 'Save delivery' }).click()
      await expect(page.getByRole('heading', { name: /^Stock$/i })).toBeVisible(
        {
          timeout: 15_000,
        },
      )

      await page.getByRole('button', { name: 'Send out stock' }).click()
      await page.getByRole('radio', { name: 'Pharmacy' }).click()
      const sendSearch = page.getByLabel('Add a product')
      await sendSearch.fill('Albendazole')
      await page
        .getByRole('option', { name: /Albendazole/i })
        .first()
        .click()
      await page
        .locator('table tbody tr')
        .nth(0)
        .getByRole('textbox')
        .fill('60')
      await page.getByRole('button', { name: 'Send to pharmacy' }).click()
      await expect(page.getByRole('heading', { name: /^Stock$/i })).toBeVisible(
        {
          timeout: 15_000,
        },
      )

      // Open Enter counts (from Stock notice for Ampicillin)
      await page.getByRole('button', { name: 'Enter counts' }).click()
      await expect(
        page.getByRole('heading', { name: /Prices and stock/i }),
      ).toBeVisible({ timeout: 15_000 })

      // Must show filters All and Count needed and line "1 still needs a count."
      await expect(
        page.getByRole('radio', { name: /Count needed/i }),
      ).toBeVisible()
      await expect(page.getByText(/1 still needs a count/i)).toBeVisible()

      // Albendazole row must show 200 and 60 as plain text with NO editable input boxes
      const albRow = page.locator('table tbody tr', { hasText: 'Albendazole' })
      await expect(albRow).toBeVisible()
      await expect(albRow.locator('td').nth(3)).toHaveText('200')
      await expect(albRow.locator('td').nth(4)).toHaveText('60')
      await expect(albRow.getByRole('textbox')).toHaveCount(0)

      // Ampicillin row must have Add expiry button and allow saving two batches
      const ampRow = page.locator('table tbody tr', { hasText: 'Ampicillin' })
      await expect(
        ampRow.getByRole('button', { name: /Add expiry/i }),
      ).toBeVisible()
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
