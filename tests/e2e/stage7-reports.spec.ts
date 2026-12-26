import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const SCREENSHOT_DIR = 'docs/review/stage-7'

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

test.describe('Stage 7: Full multi-role path and Reports', () => {
  test('receive -> send -> patient -> bill -> pay -> dispense -> admit -> deposit -> discharge -> close day -> reports', async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    mkdirSync(SCREENSHOT_DIR, { recursive: true })

    const code = `s7e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Palm Valley Stage 7',
      shortName: 'PV S7',
      staffSpecs: [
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
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
        {
          username: 'viewer1',
          full_name: 'Dr. Paul Enow',
          roles: ['viewer'],
          must_change_password: false,
        },
        {
          username: 'admin2',
          full_name: 'Helen Mbua',
          roles: ['admin'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const adminStaffId = hosp.staff[0].staffId
    const wardId = randomUUID()
    const consultId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()

    await admin.from('services').insert([
      {
        id: wardId,
        clinic_id: hosp.clinicId,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
      {
        id: consultId,
        clinic_id: hosp.clinicId,
        name: 'General consultation',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: adminStaffId,
        seq: 3,
      },
    ])
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Paracetamol',
      strength: '500 mg',
      form: 'tablet',
      category: 'Medicine',
      smallest_unit_name: 'tablet',
      low_stock_level: 100,
      active: true,
      created_by: adminStaffId,
      seq: 4,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'tablet',
      size: 1,
      selling_price: 25,
      active: true,
      created_by: adminStaffId,
      seq: 5,
    })
    await admin.from('clinics').update({ last_seq: 5 }).eq('id', hosp.clinicId)

    // Storekeeper context
    const storeCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const storePage = await storeCtx.newPage()
    // Cashier context
    const cashCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const cashPage = await cashCtx.newPage()
    await stubPrint(cashPage)
    // Pharmacist context
    const pharmCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const pharmPage = await pharmCtx.newPage()
    // Admin context
    const adminCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const adminPage = await adminCtx.newPage()
    // Viewer context
    const viewerCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const viewerPage = await viewerCtx.newPage()

    try {
      // 1. Storekeeper receives stock and sends some to pharmacy
      const storeCred = hosp.staff.find((s) => s.username === 'store1')!
      await loginAndSetup(
        storePage,
        code,
        'store1',
        storeCred.password,
        /Stock/i,
      )
      await storePage.getByRole('button', { name: 'Receive stock' }).click()
      await storePage.getByRole('radio', { name: /Type by hand/i }).click()
      await storePage.getByLabel('Supplier', { exact: true }).fill('Fako Med')
      const recSearch = storePage.getByLabel('Add a product')
      await recSearch.fill('Paracetamol')
      await storePage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await storePage.getByLabel(/Paracetamol.*Quantity/i).fill('200')
      await storePage.getByLabel(/Paracetamol.*Batch/i).fill('P701')
      await storePage.getByLabel(/Paracetamol.*Expiry/i).fill('12/2027')
      await storePage.getByRole('button', { name: 'Save delivery' }).click()
      await expect(
        storePage.getByRole('heading', { name: /^Stock$/i }),
      ).toBeVisible({ timeout: 15_000 })

      await storePage.getByRole('button', { name: 'Send out stock' }).click()
      await storePage.getByRole('radio', { name: 'Pharmacy' }).click()
      const sendSearch = storePage.getByLabel('Add a product')
      await sendSearch.fill('Paracetamol')
      await storePage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await storePage
        .locator('table tbody tr')
        .nth(0)
        .getByRole('textbox')
        .fill('80')
      await storePage.getByRole('button', { name: 'Send to pharmacy' }).click()
      await expect(
        storePage.getByRole('heading', { name: /^Stock$/i }),
      ).toBeVisible({ timeout: 15_000 })

      // Wait for store ops to reach server
      await expect
        .poll(
          async () => {
            const { count } = await admin
              .from('stock_levels')
              .select('*', { count: 'exact', head: true })
              .eq('clinic_id', hosp.clinicId)
            return count ?? 0
          },
          { timeout: 20_000 },
        )
        .toBeGreaterThanOrEqual(2)

      // 2. Cashier registers patient, opens bill, adds consult + drug, takes payment
      const cashCred = hosp.staff.find((s) => s.username === 'cashier1')!
      await loginAndSetup(
        cashPage,
        code,
        'cashier1',
        cashCred.password,
        /Cashier/i,
      )
      await cashPage
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await cashPage.getByLabel('Full name').fill('Brenda Tanyi')
      await cashPage.getByRole('textbox', { name: 'Age' }).fill('32')
      await cashPage.getByRole('radio', { name: 'Female' }).click()
      await cashPage
        .getByRole('button', { name: /Save and open bill/i })
        .click()

      const billSearch = cashPage.getByRole('combobox').first()
      await expect(billSearch).toBeVisible({ timeout: 15_000 })
      await billSearch.fill('General consultation')
      await cashPage
        .getByRole('option', { name: /General consultation/i })
        .first()
        .click()
      await billSearch.fill('Paracetamol')
      await cashPage
        .getByRole('option', { name: /Paracetamol/i })
        .first()
        .click()
      await cashPage.getByRole('button', { name: /Take payment/i }).click()
      await cashPage.getByRole('radio', { name: 'Cash' }).click()
      await cashPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashPage.getByText('Payment saved')).toBeVisible({
        timeout: 15_000,
      })
      await cashPage.getByRole('button', { name: /Back to Cashier/i }).click()

      // 3. Pharmacist dispenses the drug
      const pharmCred = hosp.staff.find((s) => s.username === 'pharmacist1')!
      await loginAndSetup(
        pharmPage,
        code,
        'pharmacist1',
        pharmCred.password,
        /Pharmacy|Waiting for drugs/i,
      )
      await expect(pharmPage.getByText('Brenda Tanyi').first()).toBeVisible({
        timeout: 25_000,
      })
      await pharmPage.getByText('Brenda Tanyi').first().click()
      await pharmPage.getByRole('button', { name: 'Dispense all' }).click()
      await expect(
        pharmPage.getByRole('heading', { name: /Pharmacy|Waiting for drugs/i }),
      ).toBeVisible({ timeout: 15_000 })

      // 4. Cashier opens Brenda Tanyi's bill, admits, takes deposit, discharges, closes the day
      await cashPage
        .getByRole('button', { name: 'Brenda Tanyi' })
        .first()
        .click()
      await cashPage.getByRole('button', { name: 'Admit', exact: true }).click()
      await cashPage.getByRole('radio', { name: /Shared ward/i }).click()
      await cashPage.getByLabel('Bed').fill('Bed 1')
      await cashPage
        .getByRole('button', { name: /Admit and take a deposit/i })
        .click()
      await expect(
        cashPage.getByRole('dialog').getByText(/Take payment/i),
      ).toBeVisible({ timeout: 15_000 })
      await cashPage
        .getByLabel(/Amount/i)
        .first()
        .pressSequentially('10000')
      await cashPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashPage.getByText('Payment saved')).toBeVisible({
        timeout: 15_000,
      })
      await cashPage.getByRole('button', { name: /Back to Cashier/i }).click()

      await cashPage.getByRole('link', { name: 'Admitted' }).click()
      await cashPage
        .getByRole('button', { name: 'Brenda Tanyi' })
        .first()
        .click()
      await cashPage
        .getByRole('button', { name: 'Discharge', exact: true })
        .click()
      await cashPage
        .getByRole('button', { name: /Discharge and print bill/i })
        .click()
      await cashPage
        .getByRole('dialog')
        .getByRole('button', { name: /Discharge and print bill/i })
        .click()
      await expect(
        cashPage.getByRole('button', { name: 'Undo discharge' }),
      ).toBeVisible({ timeout: 15_000 })

      // Close shift
      await cashPage.getByRole('link', { name: 'Close shift' }).click()
      await expect(
        cashPage.getByRole('heading', { name: /Close shift/i }).first(),
      ).toBeVisible({ timeout: 15_000 })
      await cashPage.getByLabel(/Cash counted/i).pressSequentially('12025')
      await cashPage
        .getByRole('button', { name: /Close shift/i })
        .last()
        .click()
      await expect(cashPage.getByText(/Your shift is closed/i)).toBeVisible({
        timeout: 15_000,
      })

      // Wait for server to have the closing
      await expect
        .poll(
          async () => {
            const { count } = await admin
              .from('cash_closings')
              .select('*', { count: 'exact', head: true })
              .eq('clinic_id', hosp.clinicId)
            return count ?? 0
          },
          { timeout: 20_000 },
        )
        .toBe(1)

      // 5. Viewer sees Reports only, and cannot open Settings
      const viewerCred = hosp.staff.find((s) => s.username === 'viewer1')!
      await loginAndSetup(
        viewerPage,
        code,
        'viewer1',
        viewerCred.password,
        /Overview|Reports/i,
      )
      await expect(
        viewerPage.getByRole('link', { name: /^Settings$/i }),
      ).toHaveCount(0)
      await expect(
        viewerPage.getByRole('link', { name: /^Cashier$/i }),
      ).toHaveCount(0)
      await viewerPage.goto(`/h/${code}/settings/hospital`)
      await viewerPage.getByRole('button', { name: /Dr\. Paul Enow/i }).click()
      await typePin(viewerPage, '1234')
      await expect(viewerPage).toHaveURL(new RegExp(`/h/${code}/reports`))

      // 6. Cashier cannot open Reports by address
      await cashPage.goto(`/h/${code}/reports/money`)
      await cashPage.getByRole('button', { name: /Grace Ndi/i }).click()
      await typePin(cashPage, '1234')
      await expect(cashPage).not.toHaveURL(new RegExp(`/h/${code}/reports`))

      // 7. Admin opens Reports and captures English screenshots
      const adminCred = hosp.staff.find((s) => s.username === 'admin2')!
      await loginAndSetup(
        adminPage,
        code,
        'admin2',
        adminCred.password,
        /Overview|Reports/i,
      )
      await expect(adminPage.getByText(/12,025/).first()).toBeVisible({
        timeout: 20_000,
      })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/overview.png` })

      await adminPage.getByRole('link', { name: 'Day reports' }).click()
      await expect(
        adminPage.getByRole('heading', { name: /Money,/i }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(adminPage.getByText(/12,025/).first()).toBeVisible()
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/money-day.png` })

      await adminPage.getByRole('radio', { name: /^Month$/i }).click()
      await expect(adminPage.getByText(/Day by day/i)).toBeVisible({
        timeout: 15_000,
      })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/money-month.png` })

      await adminPage.getByRole('link', { name: 'Debts' }).click()
      await expect(
        adminPage.getByRole('heading', { name: /^Debts$/i }),
      ).toBeVisible({ timeout: 15_000 })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/debts.png` })

      await adminPage.getByRole('link', { name: 'Shift reports' }).click()
      await expect(adminPage.getByText('Grace Ndi').first()).toBeVisible({
        timeout: 15_000,
      })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/closings.png` })

      await adminPage.getByRole('link', { name: 'Stock', exact: true }).click()
      await expect(
        adminPage.getByRole('heading', { name: /Stock report/i }),
      ).toBeVisible({ timeout: 15_000 })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/stock-report.png` })

      await adminPage.getByRole('link', { name: /Activity log/i }).click()
      await expect(
        adminPage.getByRole('heading', { name: /Activity log/i }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(adminPage.getByText('Brenda Tanyi').first()).toBeVisible({
        timeout: 15_000,
      })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/activity-log.png` })

      await adminPage.getByRole('link', { name: /To check/i }).click()
      await expect(
        adminPage.getByRole('heading', { name: /^Issues$/i }),
      ).toBeVisible({ timeout: 15_000 })
      await adminPage.waitForTimeout(300)
      await adminPage.screenshot({ path: `${SCREENSHOT_DIR}/issues.png` })
    } finally {
      await storeCtx.close()
      await cashCtx.close()
      await pharmCtx.close()
      await adminCtx.close()
      await viewerCtx.close()
      await deleteE2eHospital(code)
    }
  })
})
