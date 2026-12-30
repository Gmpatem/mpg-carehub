import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const SHOTS_DIR = path.join(process.cwd(), 'test-results', 'new-layout-shots')

async function loginFresh(
  page: Page,
  code: string,
  username: string,
  password: string,
  label: string,
  expectedHeading: RegExp,
) {
  await completeBrowserOnboarding(page, {
    code,
    username,
    password,
    pin: '1234',
    computerName: label,
  })
  await expect(
    page.getByRole('heading', { name: expectedHeading }).first(),
  ).toBeVisible({ timeout: 20_000 })
}

test.describe('New Layout end-to-end walkthrough and screenshots', () => {
  test.setTimeout(180_000)

  test('office menus, bell, end-of-shift, price confirmation, Director undo at 390px, and offline start', async ({
    browser,
  }) => {
    fs.mkdirSync(SHOTS_DIR, { recursive: true })
    const code = `nlw-${Date.now().toString(36)}`
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code,
      name: 'New Layout Clinic',
      shortName: 'NLC',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin'],
          must_change_password: false,
        },
        {
          username: 'accountant1',
          full_name: 'Paul Mba',
          roles: ['accountant'],
          must_change_password: false,
        },
        {
          username: 'treasurer1',
          full_name: 'Clarisse Nji',
          roles: ['treasurer'],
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
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
      ],
    })

    const ctxAcc = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctxTr = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctxDir = await browser.newContext({
      viewport: { width: 390, height: 844 },
    })
    const ctxCash = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctxPharm = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })

    try {
      const pw = (u: string) =>
        hosp.staff.find((s) => s.username === u)!.password
      const pAcc = await ctxAcc.newPage()
      const pTr = await ctxTr.newPage()
      const pDir = await ctxDir.newPage()
      const pCash = await ctxCash.newPage()
      const pPharm = await ctxPharm.newPage()

      // Seed one service via admin API so price list flow has an item
      const svcId = crypto.randomUUID()
      const dirRow = hosp.staff.find((s) => s.username === 'admin1')!
      await admin.from('services').insert({
        id: svcId,
        clinic_id: hosp.clinicId,
        name: 'Consultation General',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: dirRow.staffId,
        seq: 100,
      })

      // 1. Accountant logs in (EN) -> sees Home + folded Administration
      await loginFresh(
        pAcc,
        code,
        'accountant1',
        pw('accountant1'),
        'Office 1',
        /Home/i,
      )
      await expect(pAcc.getByText(/Received today/i)).toBeVisible({
        timeout: 15_000,
      })
      await pAcc.waitForTimeout(350)
      await pAcc.screenshot({
        path: path.join(SHOTS_DIR, '01-accountant-home-en.png'),
      })

      // 2. Cashier and Pharmacist log in -> open Cashier & Pharmacy Queue pages
      await loginFresh(
        pCash,
        code,
        'cashier1',
        pw('cashier1'),
        'Cashier 1',
        /Cashier/i,
      )
      await pCash.screenshot({
        path: path.join(SHOTS_DIR, '02-cashier-queue-en.png'),
      })
      await loginFresh(
        pPharm,
        code,
        'pharmacist1',
        pw('pharmacist1'),
        'Pharmacy 1',
        /Pharmacy|Waiting for drugs/i,
      )
      // Verify Ask the store & New list stay visible (AppShell header race fix!)
      await expect(
        pPharm.getByRole('button', { name: /New list/i }),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        pPharm.getByRole('button', { name: /Ask the store/i }),
      ).toBeVisible({ timeout: 10_000 })
      await pPharm.screenshot({
        path: path.join(SHOTS_DIR, '03-pharmacy-queue-en.png'),
      })

      // 3. Offline check for Cashier & Pharmacist (no internet shows top indicator)
      await ctxCash.setOffline(true)
      await ctxPharm.setOffline(true)
      await expect(pCash.getByText(/No internet since/i)).toBeVisible({
        timeout: 10_000,
      })
      await expect(pPharm.getByText(/No internet since/i)).toBeVisible({
        timeout: 10_000,
      })
      await ctxCash.setOffline(false)
      await ctxPharm.setOffline(false)

      // 4. Accountant enters a new price list (2000 -> 3000) -> waits for second yes
      await pAcc.getByRole('button', { name: /Administration/i }).click()
      await pAcc.getByRole('link', { name: /^Prices$/i }).click()
      await expect(
        pAcc.getByRole('button', { name: /Enter new prices/i }),
      ).toBeVisible({ timeout: 10_000 })
      await pAcc.getByRole('button', { name: /Enter new prices/i }).click()
      await pAcc.getByRole('combobox').last().click()
      await pAcc.getByRole('option', { name: /Consultation General/i }).click()
      await pAcc.getByRole('textbox', { name: 'New price' }).fill('3000')
      await pAcc.getByRole('button', { name: /Save price list/i }).click()
      await expect(pAcc.getByText(/Waiting/i).first()).toBeVisible({
        timeout: 10_000,
      })
      await pAcc.screenshot({
        path: path.join(SHOTS_DIR, '04-prices-waiting-en.png'),
      })

      // 5. Treasurer logs in -> confirms price list on Home (YesCard!)
      await loginFresh(
        pTr,
        code,
        'treasurer1',
        pw('treasurer1'),
        'Treasury 1',
        /Home/i,
      )
      await expect(pTr.getByText(/Cash waiting for you/i)).toBeVisible({
        timeout: 15_000,
      })
      await pTr.getByRole('button', { name: /Pending price approval/ }).click()
      await expect(
        pTr.getByRole('dialog').getByText(/Consultation General/i),
      ).toBeVisible({
        timeout: 20_000,
      })
      await pTr.screenshot({
        path: path.join(SHOTS_DIR, '05-treasurer-home-en.png'),
      })
      await pTr
        .getByRole('button', { name: 'Confirm prices', exact: true })
        .first()
        .click()
      await expect(
        pTr.getByRole('button', { name: /Pending price approval/ }),
      ).toHaveCount(0, {
        timeout: 15_000,
      })

      // 6. Accountant approves a new cashier while Director is away
      await pAcc.getByRole('link', { name: /^Staff$/i }).click()
      await pAcc
        .getByRole('button', { name: /Add staff|Add a person/i })
        .first()
        .click()
      await pAcc
        .getByRole('textbox', { name: /Full name/i })
        .first()
        .fill('Linda Kome')
      await pAcc
        .getByRole('group', { name: /Roles/i })
        .getByRole('button', { name: /Cashier/i })
        .click()
      await pAcc
        .getByRole('button', { name: /Director not here, approve now/i })
        .click()
      await expect(pAcc.getByText(/Linda Kome/i).first()).toBeVisible({
        timeout: 15_000,
      })
      await pAcc.keyboard.press('Escape')

      // 7. Director opens at 390px phone width -> sees Linda Kome -> presses Undo!
      await loginFresh(pDir, code, 'admin1', pw('admin1'), 'Phone 1', /Home/i)
      await expect(pDir.getByText(/Linda Kome/i)).toBeVisible({
        timeout: 20_000,
      })
      await pDir.waitForTimeout(350)
      await pDir.screenshot({
        path: path.join(SHOTS_DIR, '06-director-home-390px-en.png'),
        fullPage: true,
      })
      await pDir.getByRole('button', { name: 'Review', exact: true }).click()
      await pDir
        .getByRole('dialog')
        .getByRole('button', { name: 'Undo', exact: true })
        .click()
      await expect(pDir.getByText(/Nothing waits for your yes/i)).toBeVisible({
        timeout: 15_000,
      })

      // Verify on server that Linda Kome is deactivated after Director Undo syncs
      await expect
        .poll(
          async () => {
            const { data: lindaRow } = await admin
              .from('staff')
              .select('active')
              .eq('clinic_id', hosp.clinicId)
              .eq('username', 'linda')
              .maybeSingle()
            return lindaRow?.active
          },
          { timeout: 15_000 },
        )
        .toBe(false)

      // 8. Check Director phone notification bell & menu drawer
      await expect(pDir.getByText(/Linda Kome is switched off/i)).toBeVisible({
        timeout: 5_000,
      })
      await pDir.getByRole('button', { name: 'Notifications' }).click()
      const bellPanel = pDir.locator('[data-slot="notification-panel"]')
      await expect(bellPanel).toBeVisible({ timeout: 10_000 })
      await expect(
        bellPanel.getByText(/New prices count now|Day report ready/i).first(),
      ).toBeVisible({ timeout: 10_000 })
      await expect(bellPanel.getByText(/kinds\./)).toHaveCount(0)
      await pDir.waitForTimeout(250)
      await pDir.screenshot({
        path: path.join(SHOTS_DIR, '07-director-bell-390px.png'),
      })
      await pDir.keyboard.press('Escape')
      await expect(pDir.locator('[data-slot="notification-panel"]')).toBeHidden(
        { timeout: 5_000 },
      )
      const toastClose = pDir
        .locator('[data-slot="toast"] button[aria-label="Close"]')
        .first()
      if (await toastClose.isVisible().catch(() => false)) {
        await toastClose.click()
      }
      await pDir.getByRole('button', { name: 'Menu' }).click()
      await pDir.waitForTimeout(200)
      await pDir.screenshot({
        path: path.join(SHOTS_DIR, '08-director-menu-390px.png'),
      })

      // 9. Quick reload + PIN unlock verification (avoid unused import warning)
      await pDir.reload()
      await pDir.getByRole('button', { name: /Helen Mbua/i }).click()
      await typePin(pDir, '1234')
      await expect(pDir.getByRole('heading', { name: /Home/i })).toBeVisible({
        timeout: 15_000,
      })
    } finally {
      await ctxAcc.close()
      await ctxTr.close()
      await ctxDir.close()
      await ctxCash.close()
      await ctxPharm.close()
      await deleteE2eHospital(code)
    }
  })
})
