import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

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

      // --- ENGLISH keyboard-only flow ---
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: /Save and open bill/i }),
      ).toBeVisible()
      await expect(page.getByLabel('Full name')).toBeFocused()
      await page.keyboard.type('Keyboard English Patient', { delay: 65 })
      await expect(page.getByLabel('Full name')).toHaveValue(
        'Keyboard English Patient',
      )
      await page.keyboard.press('Tab') // Phone
      await page.keyboard.type('677001122', { delay: 65 })
      await expect(page.getByLabel(/Phone/i)).toHaveValue('677001122')
      await page.keyboard.press('Tab') // Female/Male radio
      await page.keyboard.press('Space') // Selects Female
      await page.keyboard.press('Tab') // Age
      await page.keyboard.type('34', { delay: 65 })
      await page.keyboard.press('Enter') // Save and open bill

      await expect(
        page.getByRole('heading', { name: 'Keyboard English Patient' }),
      ).toBeVisible({ timeout: 15_000 })

      const enSearch = page.getByPlaceholder(/Search services or drugs/i)
      await expect(enSearch).toBeFocused()
      await page.keyboard.type('General Consultation', { delay: 65 })
      await expect(
        page.getByRole('option', { name: /General Consultation/i }),
      ).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await page.keyboard.type('Blood Sugar Test', { delay: 65 })
      await expect(
        page.getByRole('option', { name: /Blood Sugar Test/i }),
      ).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await expect(page.getByText('7,000').first()).toBeVisible()
      await page.keyboard.press('F4')
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Take payment' }),
      ).toBeVisible()
      // Move to Cash given using keyboard: Amount -> Method Choice -> Cash given
      const cashGiven = page.getByLabel('Cash given')
      await cashGiven.focus()
      await page.keyboard.type('10000', { delay: 65 })
      await expect(page.getByText('Change due')).toBeVisible()
      await page.keyboard.press('Enter')

      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await expect(page.getByText('Keyboard English Patient')).toBeVisible()

      // --- FRENCH keyboard-only flow ---
      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(page.getByRole('heading', { name: 'Caisse' })).toBeVisible({
        timeout: 10_000,
      })

      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: /Enregistrer et ouvrir la facture/i }),
      ).toBeVisible()
      await expect(page.getByLabel('Nom complet')).toBeFocused()
      await page.keyboard.type('Patient Clavier Francais', { delay: 65 })
      await expect(page.getByLabel('Nom complet')).toHaveValue(
        'Patient Clavier Francais',
      )
      await page.keyboard.press('Tab')
      await page.keyboard.type('699001122', { delay: 65 })
      await page.keyboard.press('Tab')
      await page.keyboard.press('Space')
      await page.keyboard.press('Tab')
      await page.keyboard.type('41', { delay: 65 })
      await page.keyboard.press('Enter')

      await expect(
        page.getByRole('heading', { name: 'Patient Clavier Francais' }),
      ).toBeVisible({ timeout: 15_000 })

      const frSearch = page.getByPlaceholder(
        /Rechercher services ou médicaments/i,
      )
      await expect(frSearch).toBeFocused()
      await page.keyboard.type('General Consultation', { delay: 65 })
      await expect(
        page.getByRole('option', { name: /General Consultation/i }),
      ).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await page.keyboard.type('Blood Sugar Test', { delay: 65 })
      await expect(
        page.getByRole('option', { name: /Blood Sugar Test/i }),
      ).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await page.keyboard.press('F4')
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Encaisser' }),
      ).toBeVisible()
      await page.getByLabel('Espèces reçues').focus()
      await page.keyboard.type('10000', { delay: 65 })
      await expect(page.getByText('Monnaie à rendre')).toBeVisible()
      await page.keyboard.press('Enter')

      await expect(page.getByText('Paiement enregistré')).toBeVisible({
        timeout: 10_000,
      })
      await page.getByRole('button', { name: 'Retour à la caisse' }).click()
      await expect(page.getByRole('heading', { name: 'Caisse' })).toBeVisible()
      await expect(page.getByText('Patient Clavier Francais')).toBeVisible()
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
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: /Save and open bill/i }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '02-new-patient-bill-mode.png'),
        animations: 'disabled',
      })

      // 2. Register patient + add item + screenshots for Bill, Take payment, Payment saved
      await page.getByLabel('Full name').fill('Beatrice Ekema')
      await page.getByLabel(/Phone/i).fill('677889900')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByRole('textbox', { name: 'Age' }).fill('28')
      await page.getByRole('button', { name: /Save and open bill/i }).click()

      await expect(
        page.getByRole('heading', { name: 'Beatrice Ekema' }),
      ).toBeVisible({ timeout: 15_000 })
      const search = page.getByPlaceholder(/Search services or drugs/i)
      await search.fill('General Consultation')
      await page.getByRole('option', { name: /General Consultation/i }).click()
      await search.fill('Blood Sugar Test')
      await page.getByRole('option', { name: /Blood Sugar Test/i }).click()
      await expect(page.getByText('7,000').first()).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '03-bill.png'),
        animations: 'disabled',
      })

      await page.keyboard.press('F4')
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Take payment' }),
      ).toBeVisible()
      await page.getByLabel('Cash given').fill('10000')
      await expect(page.getByText('Change due')).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '04-take-payment.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page.screenshot({
        path: path.join(SHOT_DIR, '05-payment-saved.png'),
        animations: 'disabled',
      })

      // Return to Cashier home -> screenshot
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await expect(page.getByText('Beatrice Ekema')).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '01-cashier-home.png'),
        animations: 'disabled',
      })

      // Open Beatrice's bill -> Refund & Correct screenshots + perform partial refund
      await page.getByText('Beatrice Ekema').click()
      await page.getByRole('button', { name: 'Correct' }).click()
      await expect(
        page
          .getByRole('dialog')
          .getByRole('heading', { name: /Correct payment/i }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SHOT_DIR, '07-correct.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: 'Cancel' }).click()

      await page.getByRole('button', { name: 'Refund' }).click()
      await expect(
        page
          .getByRole('dialog')
          .getByRole('heading', { name: /Refund payment/i }),
      ).toBeVisible()
      await page.getByLabel('Refund amount').fill('1000')
      await page.getByLabel('Reason').fill('Partial lab waiver')
      await page.screenshot({
        path: path.join(SHOT_DIR, '06-refund.png'),
        animations: 'disabled',
      })
      await page.getByRole('button', { name: 'Refund and print slip' }).click()
      await expect(page.locator('#root').getByText('C1-00002')).toBeVisible({
        timeout: 10_000,
      })

      // 3. Dedicated walk-in sale test (products only)
      await page.getByRole('link', { name: 'Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: 'Walk-in sale' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Walk-in sale' }).click()
      await expect(
        page.getByRole('heading', { name: 'Walk-in sale' }),
      ).toBeVisible()
      const walkSearch = page.getByPlaceholder(/Search drugs or stock items/i)
      await walkSearch.fill('General Consultation')
      await expect(
        page.getByRole('option', { name: /General Consultation/i }),
      ).toHaveCount(0)
      await walkSearch.fill('Amoxicillin')
      await page.getByRole('option', { name: /Amoxicillin/i }).click()
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await page.keyboard.press('F4')
      await page.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible()
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

      // 4. Dedicated emergency unknown patient matched to existing Samuel Tabi
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: 'Emergency, open bill now' }),
      ).toBeVisible()
      await page
        .getByRole('button', { name: 'Emergency, open bill now' })
        .click()
      await expect(page.getByText('Unknown patient').first()).toBeVisible()
      await page
        .getByPlaceholder(/Search services or drugs/i)
        .fill('Wound Dressing')
      await page.getByRole('option', { name: /Wound Dressing/i }).click()
      await page.getByRole('button', { name: 'Add patient details' }).click()
      await page
        .getByPlaceholder(/Search by name, number, or phone/i)
        .fill('Samuel Tabi')
      await page.getByRole('button', { name: 'Move bill here' }).click()
      await expect(
        page.getByRole('heading', { name: 'Samuel Tabi' }),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        page.getByText('Emergency', { exact: true }).first(),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Pay later' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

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
        .getByPlaceholder(/Search services or drugs/i)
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

      // 6. Close the day screenshot
      await page.getByRole('link', { name: 'Close the day' }).click()
      await expect(
        page.getByRole('heading', { name: 'Close the day', level: 1 }),
      ).toBeVisible()
      await page.getByLabel('Cash counted').fill('7000')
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
