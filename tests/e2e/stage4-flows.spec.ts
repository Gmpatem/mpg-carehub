import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'
import {
  addBillItem,
  fillNewPatientOnNewBill,
  goToPayment,
  itemSearchIn,
  linkBillToPatient,
  openEmergency,
  openPaymentAction,
  openQueueBill,
  saveEmergency,
  startWalkInSale,
  takeCash,
} from './helpers/cashierUi.js'

const SHOT_DIR = path.resolve('docs/review/stage-4')

async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      window.setTimeout(() => {
        window.dispatchEvent(new Event('afterprint'))
      }, 60)
    }
  })
}

async function loginAndSetup(
  page: Page,
  code: string,
  username: string,
  password: string,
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

  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible({
    timeout: 25_000,
  })
}

async function seedCatalog(clinicId: string, staffId: string) {
  const admin = makeE2eAdminClient()
  const svcConsultId = randomUUID()
  const svcLabId = randomUUID()
  const svcEmergId = randomUUID()
  const prodId = randomUUID()
  const unitId = randomUUID()

  await admin.from('services').insert([
    {
      id: svcConsultId,
      clinic_id: clinicId,
      name: 'General Consultation',
      category: 'consultation',
      price: 5000,
      active: true,
      created_by: staffId,
      seq: 10,
    },
    {
      id: svcLabId,
      clinic_id: clinicId,
      name: 'Blood Sugar Test',
      category: 'lab',
      price: 2000,
      active: true,
      created_by: staffId,
      seq: 11,
    },
    {
      id: svcEmergId,
      clinic_id: clinicId,
      name: 'Wound Dressing',
      category: 'procedure',
      price: 1500,
      active: true,
      created_by: staffId,
      seq: 12,
    },
  ])
  await admin.from('products').insert({
    id: prodId,
    clinic_id: clinicId,
    name: 'Amoxicillin',
    strength: '500 mg',
    form: 'Capsule',
    category: 'Antibiotic',
    smallest_unit_name: 'capsule',
    low_stock_level: 10,
    active: true,
    created_by: staffId,
    seq: 13,
  })
  await admin.from('product_units').insert({
    id: unitId,
    clinic_id: clinicId,
    product_id: prodId,
    name: 'pack',
    size: 10,
    selling_price: 1000,
    active: true,
    created_by: staffId,
    seq: 14,
  })
  await admin.from('clinics').update({ last_seq: 14 }).eq('id', clinicId)
  return { svcConsultId, svcLabId, svcEmergId, prodId, unitId }
}

test.describe('Stage 4: Keyboard flows (EN & FR), dedicated cases, and review screenshots', () => {
  test('keyboard-only main path in English and French', async ({ browser }) => {
    test.setTimeout(180_000)

    const code = `s4k-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Keyboard Clinic',
      shortName: 'S4 Keys',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    await seedCatalog(hosp.clinicId, hosp.staff[0].staffId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    await stubPrint(page)

    try {
      await loginAndSetup(
        page,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )

      // The same steps in both languages, without the mouse.
      const steps = [
        {
          language: 'English',
          page: 'Cashier',
          name: 'Keyboard English Patient',
          fullName: 'Full name',
          phoneLabel: /Phone/i,
          phone: '677001122',
          age: '34',
          change: 'Change to give',
          saved: 'Payment saved',
        },
        {
          language: 'Français',
          page: 'Caisse',
          name: 'Patient Clavier Francais',
          fullName: 'Nom complet',
          phoneLabel: /Téléphone/i,
          phone: '699001122',
          age: '41',
          change: 'Monnaie à rendre',
          saved: 'Paiement enregistré',
        },
      ]
      for (const step of steps) {
        await page.getByRole('button', { name: /Grace Ndi/ }).click()
        await page.getByRole('radio', { name: step.language }).click()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(
          page.getByRole('heading', { name: step.page, exact: true }),
        ).toBeVisible({ timeout: 10_000 })

        await page.keyboard.press('F2')
        const popup = page.getByRole('dialog')
        await expect(popup.getByRole('textbox').first()).toBeFocused()
        await page.keyboard.press('Shift+Tab') // The tab Find patient
        await page.keyboard.press('ArrowRight') // New patient
        const fullName = popup.getByLabel(step.fullName)
        await expect(fullName).toBeFocused()
        await page.keyboard.type(step.name, { delay: 65 })
        await expect(fullName).toHaveValue(step.name)
        await page.keyboard.press('Tab') // Phone
        await page.keyboard.type(step.phone, { delay: 65 })
        await expect(popup.getByLabel(step.phoneLabel)).toHaveValue(step.phone)
        await page.keyboard.press('Tab') // Female/Male radio
        await page.keyboard.press('Space') // Selects Female
        await page.keyboard.press('Tab') // Age
        await page.keyboard.type(step.age, { delay: 65 })
        await page.keyboard.press('Enter') // Use patient
        await expect(popup.getByText(step.name).first()).toBeVisible({
          timeout: 15_000,
        })

        // The items come next, without touching anything
        await expect(popup.getByRole('combobox').first()).toBeFocused()
        for (const item of ['General Consultation', 'Blood Sugar Test']) {
          await page.keyboard.type(item, { delay: 65 })
          await expect(
            popup.getByRole('option', { name: new RegExp(item, 'i') }),
          ).toBeVisible()
          await page.keyboard.press('Enter')
          await expect(popup.getByRole('row', { name: item })).toBeVisible()
        }
        await expect(popup.getByText(/7[,\s\u202f]000/).first()).toBeVisible()

        await page.keyboard.press('F4')
        await expect(popup).toBeHidden()
        await expect(
          page.locator('[data-slot="ws-bill"]').getByRole('heading', {
            name: step.name,
          }),
        ).toBeVisible({ timeout: 15_000 })
        await page.keyboard.type('10000', { delay: 65 })
        await expect(page.getByText(step.change)).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(page.getByText(step.saved)).toBeVisible({
          timeout: 10_000,
        })
      }
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('emergency match, walk-in, late item on older visit, refund, and English review screenshots', async ({
    browser,
  }) => {
    test.setTimeout(180_000)
    mkdirSync(SHOT_DIR, { recursive: true })

    const code = `s4f-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Palm Valley Test Clinic',
      shortName: 'Palm Valley',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'admin'],
          must_change_password: false,
        },
      ],
    })
    await seedCatalog(hosp.clinicId, hosp.staff[0].staffId)
    const admin = makeE2eAdminClient()

    // Seed an existing patient + an older visit (2 days ago) for the late-item test
    const existingPtId = randomUUID()
    const olderVisitId = randomUUID()
    const twoDaysAgo = new Date(
      Date.now() - 2 * 24 * 60 * 60 * 1000,
    ).toISOString()
    await admin.from('patients').insert({
      id: existingPtId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-7001',
      full_name: 'Samuel Tabi',
      phone: '675443322',
      sex: 'male',
      created_by: hosp.staff[0].staffId,
      seq: 20,
    })
    await admin.from('visits').insert({
      id: olderVisitId,
      clinic_id: hosp.clinicId,
      patient_id: existingPtId,
      visit_number: 'V-07001',
      opened_at: twoDaysAgo,
      is_walk_in: false,
      is_emergency: false,
      created_by: hosp.staff[0].staffId,
      seq: 21,
    })
    await admin.from('clinics').update({ last_seq: 21 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    await stubPrint(page)

    try {
      await loginAndSetup(
        page,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )

      // 1. Screenshot: New patient (bill mode)
      const popup = await fillNewPatientOnNewBill(page, {
        name: 'Beatrice Ekema',
        phone: '677889900',
        age: '28',
      })
      await page.screenshot({
        path: path.join(SHOT_DIR, '02-new-patient-bill-mode.png'),
        animations: 'disabled',
      })

      // 2. Register patient + add item + screenshots for Bill, Take payment, Payment saved
      await popup.getByRole('button', { name: 'Use patient' }).click()
      await expect(popup.getByText('Beatrice Ekema').first()).toBeVisible({
        timeout: 15_000,
      })
      await addBillItem(popup, 'General Consultation')
      await addBillItem(popup, 'Blood Sugar Test')
      await expect(page.getByText('7,000').first()).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '03-bill.png'),
        animations: 'disabled',
      })

      await goToPayment(page)
      await page.getByLabel('Cash received').fill('10000')
      await expect(page.getByText('Change to give')).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '04-take-payment.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: /Take payment & print/ }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page.screenshot({
        path: path.join(SHOT_DIR, '05-payment-saved.png'),
        animations: 'disabled',
      })

      // The queue with the bill still open -> screenshot
      await openQueueBill(page, 'Beatrice Ekema')
      await page.screenshot({
        path: path.join(SHOT_DIR, '01-cashier-home.png'),
        animations: 'disabled',
      })

      // Correct and Refund on the bill -> screenshots + a partial refund
      await openPaymentAction(page, 'Correct')
      await expect(page.getByLabel('Correct amount')).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '07-correct.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()

      await openPaymentAction(page, 'Refund')
      await page.getByLabel('Amount to refund').fill('1000')
      await page.getByLabel('Reason').fill('Partial lab waiver')
      await page.screenshot({
        path: path.join(SHOT_DIR, '06-refund.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: 'Confirm refund' }).click()
      await expect(page.locator('#root').getByText(/C1-00002/)).toBeVisible({
        timeout: 10_000,
      })

      // 3. Dedicated walk-in sale test (products only)
      const walkIn = await startWalkInSale(page)
      await itemSearchIn(walkIn).fill('General Consultation')
      await page.waitForTimeout(400)
      await expect(
        walkIn.getByRole('option', { name: /General Consultation/i }),
      ).toHaveCount(0)
      await addBillItem(walkIn, 'Amoxicillin')
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await goToPayment(page)
      await takeCash(page, '1000')

      // 4. Dedicated emergency unknown patient matched to existing Samuel Tabi
      const emergency = await openEmergency(page)
      await addBillItem(emergency, 'Wound Dressing')
      await saveEmergency(emergency)
      await openQueueBill(page, 'Unknown patient')
      await linkBillToPatient(page, 'Samuel Tabi')
      await expect(
        page.getByText('Emergency', { exact: true }).first(),
      ).toBeVisible()

      // 5. Dedicated late item test on older visit V-07001 (navigate via Patients -> Samuel Tabi -> V-07001 to stay unlocked!)
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
      await page.getByText('Samuel Tabi').click()
      await expect(
        page.getByRole('heading', { name: 'Samuel Tabi' }),
      ).toBeVisible()
      await page.getByText('V-07001').click()
      await expect(
        page.getByRole('heading', { name: 'Samuel Tabi' }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByLabel('Given date')).toBeVisible()
      await expect(page.getByLabel('Time')).toBeVisible()
      // Set an earlier hospital day so the item is truly late (Item 26)
      await page.getByLabel('Given date').fill('2026-12-24')
      await page
        .getByPlaceholder(/Add service or scan/i)
        .fill('Blood Sugar Test')
      await page.getByRole('option', { name: /Blood Sugar Test/i }).click()
      await expect(page.getByText('Late', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Pay later' }).click()

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('bill_items')
              .select('given_at')
              .eq('visit_id', olderVisitId)
            return data?.[0]?.given_at ?? null
          },
          { timeout: 20_000 },
        )
        .not.toBeNull()

      // 6. Close shift screenshot
      await page.getByRole('link', { name: 'Close shift' }).click()
      await expect(
        page.getByRole('heading', { name: 'Close shift', level: 1 }),
      ).toBeVisible()
      await page.getByLabel('Actual cash counted').fill('7000')
      await page.screenshot({
        path: path.join(SHOT_DIR, '08-close-day.png'),
        animations: 'disabled',
      })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
