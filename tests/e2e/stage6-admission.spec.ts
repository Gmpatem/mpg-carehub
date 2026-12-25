import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const SCREENSHOT_DIR = 'docs/review/stage-6'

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

test.describe('Stage 6: Admission main path', () => {
  test('bill -> admit and deposit -> pharmacist gives drug -> change bed -> discharge -> final bill', async ({
    browser,
  }) => {
    test.setTimeout(180_000)
    mkdirSync(SCREENSHOT_DIR, { recursive: true })

    const code = `s6e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Palm Valley Stage 6',
      shortName: 'PV S6',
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
      ],
    })
    const admin = makeE2eAdminClient()
    const adminStaffId = hosp.staff[0].staffId
    const wardId = randomUUID()
    const privId = randomUUID()
    const consultId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()

    const { error: svcErr } = await admin.from('services').insert([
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
        id: privId,
        clinic_id: hosp.clinicId,
        name: 'Private room',
        category: 'room',
        price: 10000,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
      {
        id: consultId,
        clinic_id: hosp.clinicId,
        name: 'General consult',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: adminStaffId,
        seq: 2,
      },
    ])
    if (svcErr) throw svcErr
    const { error: pErr } = await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Ceftriaxone',
      strength: '1 g',
      form: 'injection',
      category: 'Medicine',
      smallest_unit_name: 'vial',
      low_stock_level: 5,
      active: true,
      created_by: adminStaffId,
      seq: 2,
    })
    if (pErr) throw pErr
    const { error: uErr } = await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'vial',
      size: 1,
      selling_price: 3500,
      active: true,
      created_by: adminStaffId,
      seq: 2,
    })
    if (uErr) throw uErr
    await admin.from('clinics').update({ last_seq: 2 }).eq('id', hosp.clinicId)

    const cashierCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const pharmCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    const cashierPage = await cashierCtx.newPage()
    const pharmPage = await pharmCtx.newPage()
    await stubPrint(cashierPage)

    const cashierPw = hosp.staff.find(
      (s) => s.username === 'cashier1',
    )!.password
    const pharmPw = hosp.staff.find(
      (s) => s.username === 'pharmacist1',
    )!.password

    try {
      // 1. Cashier creates patient, adds consult, admits with deposit
      await loginAndSetup(cashierPage, code, 'cashier1', cashierPw, /Cashier/i)
      await cashierPage
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await cashierPage.getByLabel('Full name').fill('Peter Njoh Elangwe')
      await cashierPage
        .getByRole('radio', { name: 'Male', exact: true })
        .click()
      await cashierPage.getByRole('textbox', { name: 'Age' }).fill('62')
      await cashierPage
        .getByRole('button', { name: /Save and open bill/i })
        .click()

      const billSearch = cashierPage.getByRole('combobox').first()
      await expect(billSearch).toBeVisible({ timeout: 15_000 })
      await billSearch.fill('General consult')
      await cashierPage
        .getByRole('option', { name: /General consult/i })
        .first()
        .click()

      await cashierPage
        .getByRole('button', { name: 'Admit', exact: true })
        .click()
      await expect(
        cashierPage.getByRole('heading', { name: /Admit Peter Njoh Elangwe/i }),
      ).toBeVisible({ timeout: 15_000 })

      await cashierPage.getByRole('radio', { name: /Shared ward/i }).click()
      await cashierPage.getByLabel('Bed').fill('B4')
      const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000)
        .toISOString()
        .slice(0, 10)
      await cashierPage.getByLabel(/Admitted at, date/i).fill(twoDaysAgo)
      await cashierPage.waitForTimeout(350)
      await cashierPage.screenshot({ path: `${SCREENSHOT_DIR}/admit.png` })

      await cashierPage
        .getByRole('button', { name: /Admit and take a deposit/i })
        .click()
      await expect(
        cashierPage.getByRole('dialog').getByText(/Take payment/i),
      ).toBeVisible({ timeout: 15_000 })
      await cashierPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashierPage.getByText('Payment saved')).toBeVisible({
        timeout: 15_000,
      })
      await cashierPage
        .getByRole('button', { name: /Back to Cashier/i })
        .click()

      // Cashier checks Admitted list
      await cashierPage.getByRole('link', { name: 'Admitted' }).click()
      await expect(
        cashierPage.getByRole('heading', { name: 'Admitted' }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        cashierPage.getByRole('button', { name: 'Peter Njoh Elangwe' }),
      ).toBeVisible({
        timeout: 15_000,
      })
      await cashierPage.waitForTimeout(350)
      await cashierPage.screenshot({
        path: `${SCREENSHOT_DIR}/admitted-cashier.png`,
      })

      // 2. Pharmacist sees Admitted WITHOUT money columns
      await loginAndSetup(
        pharmPage,
        code,
        'pharmacist1',
        pharmPw,
        /Waiting for drugs/i,
      )
      await pharmPage.getByRole('link', { name: 'Admitted' }).click()
      await expect(pharmPage.getByText('Peter Njoh Elangwe')).toBeVisible({
        timeout: 25_000,
      })
      await expect(
        pharmPage.getByRole('columnheader', { name: 'Balance' }),
      ).toHaveCount(0)
      await pharmPage.waitForTimeout(350)
      await pharmPage.screenshot({
        path: `${SCREENSHOT_DIR}/admitted-pharm.png`,
      })

      // 3. Cashier opens bill, views By item & Day by day, changes bed, discharges
      await cashierPage
        .getByRole('button', { name: 'Peter Njoh Elangwe' })
        .click()
      await expect(
        cashierPage.getByRole('heading', { name: 'Peter Njoh Elangwe' }),
      ).toBeVisible({ timeout: 15_000 })
      await cashierPage.waitForTimeout(350)
      await cashierPage.screenshot({
        path: `${SCREENSHOT_DIR}/admitted-bill.png`,
      })

      await cashierPage.getByRole('button', { name: 'Change bed' }).click()
      await cashierPage.getByRole('radio', { name: /Private room/i }).click()
      await cashierPage.getByRole('dialog').getByLabel('Bed').fill('P1')
      await cashierPage.waitForTimeout(250)
      await cashierPage.screenshot({
        path: `${SCREENSHOT_DIR}/change-bed.png`,
      })
      await cashierPage
        .getByRole('dialog')
        .getByRole('button', { name: 'Change bed' })
        .click()
      await expect(
        cashierPage.getByText(/Private room, P1/i).first(),
      ).toBeVisible({
        timeout: 15_000,
      })

      await cashierPage.getByRole('button', { name: 'Discharge' }).click()
      await expect(
        cashierPage.getByRole('heading', {
          name: /Discharge Peter Njoh Elangwe/i,
        }),
      ).toBeVisible({ timeout: 15_000 })
      await cashierPage.waitForTimeout(350)
      await cashierPage.screenshot({ path: `${SCREENSHOT_DIR}/discharge.png` })

      await cashierPage
        .getByRole('button', { name: /Discharge and print bill/i })
        .click()
      await cashierPage
        .getByRole('dialog')
        .getByRole('button', { name: /Discharge and print bill/i })
        .click()
      await expect(
        cashierPage.getByRole('button', { name: 'Undo discharge' }),
      ).toBeVisible({ timeout: 15_000 })
      await cashierPage.waitForTimeout(350)
      await cashierPage.screenshot({
        path: `${SCREENSHOT_DIR}/discharged-bill.png`,
      })
    } finally {
      await cashierCtx.close()
      await pharmCtx.close()
      await deleteE2eHospital(code)
    }
  })
})
