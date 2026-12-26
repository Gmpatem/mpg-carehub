import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const SCREENSHOT_DIR = 'docs/review/stage-5'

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

async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      window.setTimeout(() => {
        window.dispatchEvent(new Event('afterprint'))
      }, 60)
    }
  })
}

test.describe('Stage 5: Pharmacy and Stock main paths', () => {
  test('delivery, send-out, count, cashier bill -> live pharmacy dispense, and unknown emergency', async ({
    browser,
  }) => {
    test.setTimeout(180_000)
    mkdirSync(SCREENSHOT_DIR, { recursive: true })

    const code = `s5e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Palm Valley Stage 5',
      shortName: 'PV S5',
      staffSpecs: [
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'pharmacist1',
          full_name: 'Joseph Tabi',
          roles: ['pharmacist'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const prod1 = randomUUID()
    const unit1 = randomUUID()
    const prod2 = randomUUID()
    const unit2 = randomUUID()

    const adminStaffId = hosp.staff[0].staffId
    const { error: prodErr } = await admin.from('products').insert([
      {
        id: prod1,
        clinic_id: hosp.clinicId,
        name: 'Paracetamol',
        strength: '500 mg',
        form: 'tablet',
        category: 'Medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 20,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
      {
        id: prod2,
        clinic_id: hosp.clinicId,
        name: 'Amoxicillin',
        strength: '500 mg',
        form: 'capsule',
        category: 'Medicine',
        smallest_unit_name: 'capsule',
        low_stock_level: 20,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
    ])
    if (prodErr) throw prodErr
    const { error: unitErr } = await admin.from('product_units').insert([
      {
        id: unit1,
        clinic_id: hosp.clinicId,
        product_id: prod1,
        name: 'tablet',
        size: 1,
        selling_price: 25,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
      {
        id: unit2,
        clinic_id: hosp.clinicId,
        product_id: prod2,
        name: 'capsule',
        size: 1,
        selling_price: 50,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
    ])
    if (unitErr) throw unitErr
    await admin.from('clinics').update({ last_seq: 2 }).eq('id', hosp.clinicId)

    const storeCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const cashierCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const pharmCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const storePage = await storeCtx.newPage()
    const cashierPage = await cashierCtx.newPage()
    const pharmPage = await pharmCtx.newPage()
    await stubPrint(cashierPage)

    try {
      const storePw = hosp.staff.find((s) => s.username === 'store1')!.password
      const cashierPw = hosp.staff.find(
        (s) => s.username === 'cashier1',
      )!.password
      const pharmPw = hosp.staff.find(
        (s) => s.username === 'pharmacist1',
      )!.password

      // 1. Storekeeper: Receive stock -> Send out to pharmacy -> Count stock
      await loginAndSetup(storePage, code, 'store1', storePw, /Stock/i)
      await storePage.screenshot({ path: `${SCREENSHOT_DIR}/stock-list.png` })

      await storePage.getByRole('button', { name: 'Receive stock' }).click()
      await expect(
        storePage.getByRole('heading', { name: 'Receive stock' }),
      ).toBeVisible()
      await storePage.getByRole('radio', { name: /Type by hand/i }).click()
      await storePage
        .getByLabel('Supplier', { exact: true })
        .fill('Fako Medical')
      await storePage
        .getByLabel('Supplier invoice', { exact: true })
        .fill('FMS-501')

      const recSearch = storePage.getByLabel('Add a product')
      await recSearch.fill('Paracetamol')
      await storePage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await recSearch.fill('Amoxicillin')
      await storePage
        .getByRole('option', { name: /Amoxicillin/i })
        .first()
        .click()

      await storePage.getByLabel(/Paracetamol.*Quantity/i).fill('100')
      await storePage.getByLabel(/Paracetamol.*Batch/i).fill('PC501')
      await storePage.getByLabel(/Paracetamol.*Expiry/i).fill('09/2028')
      await storePage.getByLabel(/Amoxicillin.*Quantity/i).fill('60')
      await storePage.getByLabel(/Amoxicillin.*Batch/i).fill('AM501')
      await storePage.getByLabel(/Amoxicillin.*Expiry/i).fill('10/2028')
      await storePage.screenshot({
        path: `${SCREENSHOT_DIR}/stock-receive.png`,
      })

      await storePage.getByRole('button', { name: 'Save delivery' }).click()
      await expect(
        storePage.getByRole('heading', { name: /^Stock$/i }),
      ).toBeVisible({ timeout: 15_000 })

      // Send out to pharmacy
      await storePage.getByRole('button', { name: 'Send out stock' }).click()
      await expect(
        storePage.getByRole('heading', { name: 'Send out stock' }),
      ).toBeVisible()
      await storePage.getByRole('radio', { name: 'Pharmacy' }).click()
      const sendSearch = storePage.getByLabel('Add a product')
      await sendSearch.fill('Paracetamol')
      await storePage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await sendSearch.fill('Amoxicillin')
      await storePage
        .getByRole('option', { name: /Amoxicillin/i })
        .first()
        .click()
      await storePage
        .locator('table tbody tr')
        .nth(0)
        .getByRole('textbox')
        .fill('40')
      await storePage
        .locator('table tbody tr')
        .nth(1)
        .getByRole('textbox')
        .fill('20')
      await storePage.screenshot({
        path: `${SCREENSHOT_DIR}/stock-send-out.png`,
      })

      await storePage.getByRole('button', { name: 'Send to pharmacy' }).click()
      await expect(
        storePage.getByRole('heading', { name: /^Stock$/i }),
      ).toBeVisible({ timeout: 15_000 })

      // Wait for server stock levels to sync
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('stock_levels')
              .select('quantity, location')
              .eq('product_id', prod1)
            const pharm =
              (data ?? []).find((r) => r.location === 'pharmacy')?.quantity ?? 0
            return pharm
          },
          { timeout: 20_000 },
        )
        .toBe(40)

      // Open product page and screenshot
      await storePage
        .getByRole('button', { name: /Paracetamol/i })
        .first()
        .click()
      await expect(
        storePage.getByRole('heading', { name: /Paracetamol/i }),
      ).toBeVisible()
      await storePage.waitForTimeout(350)
      await storePage.screenshot({
        path: `${SCREENSHOT_DIR}/stock-product.png`,
      })

      // 2. Pharmacist opens waiting list (stays open while cashier bills!)
      await loginAndSetup(
        pharmPage,
        code,
        'pharmacist1',
        pharmPw,
        /Waiting for drugs/i,
      )

      // 3. Cashier bills both drugs and takes payment
      await loginAndSetup(cashierPage, code, 'cashier1', cashierPw, /Cashier/i)
      await cashierPage
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await cashierPage.getByLabel('Full name').fill('Florence Mokube')
      await cashierPage.getByRole('radio', { name: 'Female' }).click()
      await cashierPage.getByRole('textbox', { name: 'Age' }).fill('34')
      await cashierPage
        .getByRole('button', { name: /Save and open bill/i })
        .click()
      const billSearch = cashierPage.getByRole('combobox').first()
      await expect(billSearch).toBeVisible({ timeout: 15_000 })
      await billSearch.fill('Paracetamol')
      await cashierPage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await billSearch.fill('Amoxicillin')
      await cashierPage
        .getByRole('option', { name: /Amoxicillin/i })
        .first()
        .click()
      await cashierPage.getByRole('button', { name: /Take payment/i }).click()
      await cashierPage.getByRole('radio', { name: 'Cash' }).click()
      await cashierPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashierPage.getByText('Payment saved')).toBeVisible({
        timeout: 15_000,
      })

      // 4. Bill appears on Pharmacist waiting list automatically!
      await expect(pharmPage.getByText('Florence Mokube').first()).toBeVisible({
        timeout: 25_000,
      })
      await pharmPage.screenshot({
        path: `${SCREENSHOT_DIR}/pharmacy-waiting.png`,
      })

      await pharmPage.getByText('Florence Mokube').first().click()
      await expect(
        pharmPage.getByRole('heading', { name: 'Florence Mokube' }),
      ).toBeVisible()
      await pharmPage.waitForTimeout(350)
      await pharmPage.screenshot({
        path: `${SCREENSHOT_DIR}/pharmacy-dispense.png`,
      })

      await pharmPage.getByRole('button', { name: 'Dispense all' }).click()
      await expect(
        pharmPage.getByRole('heading', { name: /Pharmacy|Waiting for drugs/i }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(pharmPage.getByText('Florence Mokube')).toHaveCount(0, {
        timeout: 10_000,
      })

      // 5. Emergency opened by Pharmacy for an unknown patient
      await pharmPage.getByRole('button', { name: 'Emergency' }).click()
      await expect(
        pharmPage.getByRole('heading', { name: /Open an emergency visit/i }),
      ).toBeVisible()
      await pharmPage.screenshot({
        path: `${SCREENSHOT_DIR}/pharmacy-emergency.png`,
      })
      await pharmPage
        .getByRole('button', { name: /Open as unknown patient/i })
        .click()
      await expect(
        pharmPage.getByRole('heading', { name: /Unknown patient/i }),
      ).toBeVisible({ timeout: 15_000 })

      const emDrugSearch = pharmPage.getByLabel('Add a drug')
      await emDrugSearch.fill('Paracetamol')
      await pharmPage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await pharmPage.getByRole('button', { name: 'Save and give out' }).click()
      await expect(
        pharmPage.getByRole('heading', { name: 'Given out' }),
      ).toBeVisible({
        timeout: 15_000,
      })
    } finally {
      await storeCtx.close()
      await cashierCtx.close()
      await pharmCtx.close()
      await deleteE2eHospital(code)
    }
  })
})
