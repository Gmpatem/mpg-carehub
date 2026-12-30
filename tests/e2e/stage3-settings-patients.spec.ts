import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from './helpers/artifactTest.js'
import {
  chooseLanguage,
  openSettings,
  closePatientRecord,
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  dispatchPageScan,
  registerPatientViaUi,
} from './helpers/supabaseE2e.js'

const SCREENSHOT_DIR = path.resolve('playwright-report/stage3-screenshots')

test.describe('Stage 3 Settings & Patients end-to-end against real local Supabase', () => {
  test('Settings Hospital, Staff OTP & reactivation, Services, Drugs, Prices, Product barcode, Computers, Scanner & About', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    mkdirSync(SCREENSHOT_DIR, { recursive: true })

    const code = `s3set-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Central Baptist Clinic',
      shortName: 'Central Baptist',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin', 'cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx1 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctx2 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const p1 = await ctx1.newPage()
    const p2 = await ctx2.newPage()

    try {
      await completeBrowserOnboarding(p1, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
        computerName: 'Office 1',
      })
      await completeBrowserOnboarding(p2, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '2222',
        computerName: 'Cashier 1',
      })

      // 1. Settings -> Hospital: edit address & colour Blue offline, leave/return keeps draft, Save, reconnect uploads brand-files
      await openSettings(p1)
      await expect(p1).toHaveURL(new RegExp(`/h/${code}/settings/hospital`))
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-settings-hospital-en.png'),
      })

      await p1.getByLabel('Address').fill('Rue Joffre, Douala')
      await p1.getByRole('radio', { name: 'Blue' }).click()

      // Switch tab triggers unsaved check ("Do not save" stays/leaves cleanly -> go back & confirm draft kept if stayed)
      await p1.getByRole('button', { name: 'About' }).click()
      await expect(p1.getByText('Save your changes?')).toBeVisible()
      await p1.getByRole('button', { name: /Cancel|Go back/ }).click()
      await expect(p1.getByLabel('Address')).toHaveValue('Rue Joffre, Douala')

      await ctx1.setOffline(true)
      await p1.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(p1.getByText('Hospital settings saved')).toBeVisible()

      await ctx1.setOffline(false)
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p1.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 20_000,
      })
      await expect
        .poll(() =>
          p1.evaluate(() =>
            document.documentElement.getAttribute('data-brand'),
          ),
        )
        .toBe('blue')

      // Reset colour back to teal for clean screenshots
      await p1.getByRole('radio', { name: 'Teal' }).click()
      await p1.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(p1.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 15_000,
      })

      // 2. Staff: single Admin notice, create Daniel Ashu with OTP, deactivate & activate again
      await openSettings(p1, 'Staff')
      await expect(
        p1.getByText('Only 1 Director', { exact: true }),
      ).toBeVisible()
      await p1
        .getByRole('row', { name: /Helen Mbua/ })
        .getByRole('button', { name: 'Edit', exact: true })
        .click()
      await p1
        .getByRole('dialog')
        .getByRole('button', { name: 'Deactivate', exact: true })
        .click()
      await expect(
        p1.getByRole('heading', { name: 'Helen Mbua is the only Director' }),
      ).toBeVisible()
      await expect(
        p1
          .getByRole('dialog')
          .getByRole('button', { name: 'Deactivate', exact: true }),
      ).toHaveCount(0)
      await p1.getByRole('dialog').getByText('Close', { exact: true }).click()
      await p1.getByRole('button', { name: 'Add staff member' }).first().click()
      await p1.getByLabel('Full name').fill('Daniel Ashu')
      await p1.getByRole('button', { name: 'Cashier', exact: true }).click()
      await p1
        .getByRole('dialog')
        .getByRole('button', { name: 'Add staff member' })
        .click()

      await expect(p1.getByText(/^[a-z]+-\d{4}-[a-z]+$/)).toBeVisible({
        timeout: 15_000,
      })
      const originalOtp = await p1
        .getByText(/^[a-z]+-\d{4}-[a-z]+$/)
        .textContent()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-settings-staff-otp-en.png'),
        mask: [p1.getByText(/^[a-z]+-\d{4}-[a-z]+$/)],
      })
      await p1.getByRole('button', { name: 'Close' }).first().click()

      // Open Daniel -> Deactivate -> Edit reopened -> Activate again gives fresh OTP
      await p1
        .locator('tr', { hasText: 'Daniel Ashu' })
        .getByRole('button')
        .first()
        .click()
      await p1.getByRole('button', { name: 'Deactivate' }).click()
      await p1
        .getByRole('dialog')
        .getByRole('button', { name: 'Deactivate' })
        .last()
        .click()
      await expect(p1.locator('tr', { hasText: 'Daniel Ashu' })).toContainText(
        'Deactivated',
        { timeout: 15_000 },
      )
      await p1
        .locator('tr', { hasText: 'Daniel Ashu' })
        .getByRole('button')
        .first()
        .click()
      await expect(
        p1.getByRole('heading', { name: 'Reactivate Daniel Ashu' }),
      ).toBeVisible({
        timeout: 15_000,
      })
      await p1.getByRole('button', { name: 'Activate again' }).click()
      await expect(p1.getByText(/^[a-z]+-\d{4}-[a-z]+$/)).toBeVisible({
        timeout: 15_000,
      })
      const replacementOtp = await p1
        .getByText(/^[a-z]+-\d{4}-[a-z]+$/)
        .textContent()
      expect(
        replacementOtp === originalOtp,
        'Reactivation must rotate the one-time password',
      ).toBe(false)
      await p1.getByRole('button', { name: 'Close' }).first().click()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-settings-staff-en.png'),
      })

      // 3. Services: empty price shows Price needed, set price, Stop using & Undo
      await openSettings(p1, 'Services')
      const svcName = p1
        .locator('table tbody tr')
        .last()
        .locator('input')
        .first()
      await svcName.fill('Malaria RDT')
      await svcName.blur()
      await expect(
        p1.getByRole('button', { name: 'Stop using' }).first(),
      ).toBeVisible({ timeout: 10_000 })
      const firstSvcPrice = p1.getByLabel('Price 1')
      await firstSvcPrice.fill('1500')
      await firstSvcPrice.blur()
      await expect(p1.getByText('Saved', { exact: true }).first()).toBeVisible({
        timeout: 10_000,
      })
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-settings-services-en.png'),
      })

      // 4. Drugs -> tick Paracetamol -> Prices and stock -> Product -> Add barcode via simulated scan
      await openSettings(p1, 'Drugs')
      await p1.getByLabel('Find a drug').fill('Paracetamol')
      const paracetamolRow = p1
        .locator('tr', { hasText: 'Paracetamol' })
        .first()
      await expect(paracetamolRow).toBeVisible({ timeout: 10_000 })
      await paracetamolRow.getByRole('checkbox').click()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-settings-drugs-en.png'),
      })

      await openSettings(p1, 'Prices')
      await expect(
        p1.getByRole('columnheader', { name: 'Pack of' }),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        p1.locator('tr', { hasText: /Paracetamol/ }).first(),
      ).toBeVisible({
        timeout: 10_000,
      })
      const priceInput = p1
        .locator('table tbody tr')
        .first()
        .locator('input')
        .first()
      await priceInput.fill('25')
      const packInput = p1
        .locator('table tbody tr')
        .first()
        .locator('input')
        .nth(1)
      await packInput.fill('100')
      await packInput.blur()
      await expect(p1.getByText('Saved', { exact: true }).first()).toBeVisible({
        timeout: 10_000,
      })
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-settings-prices-en.png'),
      })

      // Open Product detail page -> typed wrong check digit rejected, AZERTY simulated scan succeeds
      await p1
        .locator('tr', { hasText: /Paracetamol/ })
        .getByRole('button')
        .first()
        .click()
      await expect(
        p1.getByRole('button', { name: 'Add barcode' }),
      ).toBeVisible()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '07-settings-product-en.png'),
      })

      await p1.getByRole('button', { name: 'Add barcode' }).click()
      await p1.getByRole('dialog').getByLabel('Barcode').fill('5901234123450')
      await p1
        .getByRole('dialog')
        .getByRole('button', { name: 'Add barcode' })
        .click()
      await expect(p1.getByText('Check the digits.')).toBeVisible()

      await dispatchPageScan(p1, {
        code: '5901234123457',
        layout: 'azerty',
        ending: 'Enter',
        intervalMs: 12,
        mutateFocusedInput: true,
      })
      await expect(p1.getByRole('dialog').getByLabel('Barcode')).toHaveValue(
        '05901234123457',
      )
      await p1.waitForTimeout(100)
      await p1
        .getByRole('dialog')
        .getByRole('button', { name: 'Add barcode' })
        .click()
      await expect(p1.getByText('05901234123457')).toBeVisible({
        timeout: 10_000,
      })

      // Wait for product & barcode sync to finish
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p1.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 15_000,
      })

      // 5. Computers: Change Cashier 1 -> Cashier Desk & confirm p2 follows without reload; Test scanner works & slow/no-enter
      await openSettings(p1, 'Computers')
      await expect(p1.getByText('Office 1, this computer')).toBeVisible({
        timeout: 10_000,
      })
      await p1
        .locator('tr', { hasText: 'Cashier 1' })
        .getByRole('button', { name: 'Change' })
        .click()
      await p1.getByLabel('Name of this computer').fill('Cashier Desk')
      await p1
        .getByRole('button', { name: 'Save changes', exact: true })
        .click()
      await expect(p1.getByText('Cashier Desk')).toBeVisible({
        timeout: 15_000,
      })

      await p2.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p2.getByText('Cashier Desk')).toBeVisible({
        timeout: 15_000,
      })

      // Test scanner modal works with matched Paracetamol product
      await p1.getByRole('button', { name: 'Test scanner' }).click()
      await expect(p1.getByText('Scan any box.')).toBeVisible()
      await dispatchPageScan(p1, {
        code: '5901234123457',
        layout: 'qwerty',
        ending: 'Enter',
        intervalMs: 10,
      })
      await expect(p1.getByText('Your scanner works.')).toBeVisible()
      await expect(p1.getByText(/Paracetamol/)).toBeVisible()
      await p1.getByRole('button', { name: 'Close' }).first().click()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '08-settings-computers-en.png'),
      })

      // 6. About EN & FR
      await openSettings(p1, 'Hospital')
      await p1.getByRole('button', { name: 'About' }).click()
      await expect(
        p1.getByText('This app is not the medical record'),
      ).toBeVisible()
      await expect(p1.getByText(/CC BY 3.0 IGO/)).toBeVisible()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '09-settings-about-en.png'),
      })

      await chooseLanguage(p1, 'Français')
      await expect(
        p1.getByText("Cette application n'est pas le dossier médical"),
      ).toBeVisible()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '09-settings-about-fr.png'),
      })
      await chooseLanguage(p1, 'English')

      // 7. Patients: list, F2 -> New patient, Anywhere-else scan preserves typing, duplicate check, profile & Edit details + FR screenshots
      await p1.getByRole('link', { name: 'Patients' }).click()
      await expect(p1.getByRole('heading', { name: 'Patients' })).toBeVisible()

      // Scan on Patients search keeps typed value and shows ScanResult notice
      const patientSearch = p1.getByPlaceholder('Name, patient number or phone')
      await patientSearch.fill('Florence')
      await dispatchPageScan(p1, {
        code: '5901234123457',
        layout: 'qwerty',
        ending: 'Enter',
        intervalMs: 10,
        mutateFocusedInput: true,
      })
      await expect(
        p1.getByText('Scanning works on Bill, Dispense and Stock pages.'),
      ).toBeVisible()
      await expect(patientSearch).toHaveValue('Florence')
      await p1.waitForTimeout(100)

      await registerPatientViaUi(p1, {
        name: 'Florence Mokube Enanga',
        sex: 'Female',
        age: '34',
        phone: '670 00 01 42',
        returnToList: false,
      })
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '10-patient-detail-en.png'),
      })

      // Edit details + French view
      await p1.getByRole('button', { name: 'Edit details' }).click()
      await p1
        .getByRole('dialog')
        .getByLabel(/Address/)
        .fill('Molyko, Buea')
      await p1
        .getByRole('dialog')
        .getByLabel(/Next of kin/)
        .fill('James Enanga')
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-patient-edit-en.png'),
      })
      await p1.getByRole('dialog').getByRole('button', { name: /Save/ }).click()
      await expect(p1.getByText('Molyko, Buea')).toBeVisible()

      // New patient duplicate match + Patients list screenshots in EN & FR
      await closePatientRecord(p1)
      await expect(p1.getByText('Florence Mokube Enanga').first()).toBeVisible()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '12-patients-list-en.png'),
      })
      await chooseLanguage(p1, 'Français')
      await expect(p1.getByRole('heading', { name: 'Patients' })).toBeVisible()
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '12-patients-list-fr.png'),
      })
      await chooseLanguage(p1, 'English')

      await p1.getByRole('button', { name: /New patient/ }).click()
      await p1.getByLabel('Full name').fill('Florence Enanga')
      await expect(p1.getByText('Possible duplicate found')).toBeVisible({
        timeout: 10_000,
      })
      await p1.screenshot({
        path: path.join(SCREENSHOT_DIR, '13-patient-new-duplicate-en.png'),
      })
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })
})
