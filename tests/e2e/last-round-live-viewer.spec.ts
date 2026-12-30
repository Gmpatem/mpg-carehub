import { expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

test.describe('Last Round PR #11 followups: Live, Viewer stock history, and wording', () => {
  test.use({ actionTimeout: 10_000 })

  test('#1, #6, #8: cash payment + 1 dispensed drug appear on Reports > Live matching Reports > Money; singular wording; Viewer product history hides Send out stock and backs to Reports > Stock', async ({
    browser,
  }) => {
    test.setTimeout(60_000)

    const code = `lrlv-${Date.now().toString(36)}`
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code,
      name: 'Live Check Clinic',
      shortName: 'LCC',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Alice Admin',
          roles: ['admin'],
          must_change_password: false,
        },
        {
          username: 'viewer1',
          full_name: 'Paul Viewer',
          roles: ['viewer'],
          must_change_password: false,
        },
      ],
    })

    const staffId = hosp.staff[0].staffId
    const nowIso = new Date().toISOString()
    const todayDate = nowIso.slice(0, 10)
    const devId = crypto.randomUUID()
    const patientId = crypto.randomUUID()
    const svcId = crypto.randomUUID()
    const prodId = crypto.randomUUID()
    const unitId = crypto.randomUUID()
    const batchId = crypto.randomUUID()
    const visitId = crypto.randomUUID()
    const svcItemId = crypto.randomUUID()
    const prodItemId = crypto.randomUUID()

    const mustOk = (res: { error: unknown }, label: string) => {
      if (res.error) throw new Error(`${label}: ${JSON.stringify(res.error)}`)
    }

    mustOk(
      await admin.from('devices').insert({
        id: devId,
        clinic_id: hosp.clinicId,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        device_kind: 'computer',
        created_by: staffId,
        seq: 2,
      }),
      'devices',
    )
    mustOk(
      await admin.from('patients').insert({
        id: patientId,
        clinic_id: hosp.clinicId,
        patient_number: 'P-0001',
        full_name: 'Mary Etta',
        sex: 'female',
        created_by: staffId,
        created_at: nowIso,
        seq: 3,
      }),
      'patients',
    )
    mustOk(
      await admin.from('services').insert({
        id: svcId,
        clinic_id: hosp.clinicId,
        name: 'Consultation',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: staffId,
        seq: 4,
      }),
      'services',
    )
    mustOk(
      await admin.from('products').insert({
        id: prodId,
        clinic_id: hosp.clinicId,
        name: 'Paracetamol 500 mg',
        category: 'medicine',
        smallest_unit_name: 'tablet',
        active: true,
        created_by: staffId,
        seq: 5,
      }),
      'products',
    )
    mustOk(
      await admin.from('product_units').insert({
        id: unitId,
        clinic_id: hosp.clinicId,
        product_id: prodId,
        name: 'tablet',
        size: 1,
        selling_price: 500,
        created_by: staffId,
        seq: 6,
      }),
      'product_units',
    )
    mustOk(
      await admin.from('batches').insert({
        id: batchId,
        clinic_id: hosp.clinicId,
        product_id: prodId,
        batch_number: 'B-101',
        expiry_date: '2028-12-31',
        created_by: staffId,
        seq: 7,
      }),
      'batches',
    )
    mustOk(
      await admin.from('stock_levels').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: prodId,
        batch_id: batchId,
        location: 'pharmacy',
        quantity: 49,
        created_by: staffId,
        seq: 8,
      }),
      'stock_levels',
    )
    mustOk(
      await admin.from('visits').insert({
        id: visitId,
        clinic_id: hosp.clinicId,
        visit_number: 'V-0001',
        patient_id: patientId,
        opened_at: nowIso,
        created_by: staffId,
        created_at: nowIso,
        seq: 9,
      }),
      'visits',
    )
    mustOk(
      await admin.from('bill_items').insert([
        {
          id: svcItemId,
          clinic_id: hosp.clinicId,
          visit_id: visitId,
          kind: 'service',
          service_id: svcId,
          product_id: null,
          name: 'Consultation',
          unit_name: 'each',
          unit_size: 1,
          quantity: 1,
          unit_price: 2000,
          amount: 2000,
          created_by: staffId,
          created_at: nowIso,
          seq: 10,
        },
        {
          id: prodItemId,
          clinic_id: hosp.clinicId,
          visit_id: visitId,
          kind: 'product',
          service_id: null,
          product_id: prodId,
          name: 'Paracetamol 500 mg',
          unit_name: 'tablet',
          unit_size: 1,
          quantity: 1,
          unit_price: 500,
          amount: 500,
          created_by: staffId,
          created_at: nowIso,
          seq: 11,
        },
      ]),
      'bill_items',
    )
    mustOk(
      await admin.from('payments').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        visit_id: visitId,
        receipt_number: 'C1-00001',
        kind: 'payment',
        method: 'cash',
        amount: 2500,
        taken_at: nowIso,
        device_id: devId,
        created_by: staffId,
        created_at: nowIso,
        seq: 12,
      }),
      'payments',
    )
    mustOk(
      await admin.from('dispenses').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        visit_id: visitId,
        bill_item_id: prodItemId,
        quantity: 1,
        kind: 'dispense',
        given_at: nowIso,
        created_by: staffId,
        created_at: nowIso,
        seq: 13,
      }),
      'dispenses',
    )
    mustOk(
      await admin.from('stock_requests').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        asked_by: staffId,
        lines: [{ product_id: prodId, quantity: 10 }],
        status: 'open',
        created_by: staffId,
        created_at: nowIso,
        seq: 14,
      }),
      'stock_requests',
    )
    // Also add a stock removal with reason 'lost' to check capitalization (#8)
    const remDocId = crypto.randomUUID()
    mustOk(
      await admin.from('stock_documents').insert({
        id: remDocId,
        clinic_id: hosp.clinicId,
        kind: 'removed',
        location: 'pharmacy',
        reason: 'lost',
        doc_date: todayDate,
        created_by: staffId,
        created_at: nowIso,
        seq: 15,
      }),
      'stock_documents',
    )
    mustOk(
      await admin.from('stock_movements').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        document_id: remDocId,
        product_id: prodId,
        batch_id: batchId,
        location: 'pharmacy',
        quantity: -1,
        kind: 'removed',
        reason: 'lost',
        created_by: staffId,
        created_at: nowIso,
        seq: 16,
      }),
      'stock_movements',
    )
    mustOk(
      await admin
        .from('clinics')
        .update({ last_seq: 16, next_device_number: 2 })
        .eq('id', hosp.clinicId),
      'clinics',
    )

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()

    try {
      // Admin registers the computer first, then Viewer signs in on it
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
        computerName: 'Office 1',
      })
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.getByRole('button', { name: /Someone else/i }).click()
      await page.getByLabel('Username').fill(hosp.staff[1].username)
      await page.getByLabel('Password').fill(hosp.staff[1].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await expect(
        page.getByRole('heading', { name: 'Choose a PIN for this computer' }),
      ).toBeVisible()
      await typePin(page, '2468')
      const pinInputs = page.locator('[data-slot="pin-field"] input')
      await pinInputs.nth(1).fill('2468')
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({
        timeout: 15_000,
      })

      // Open Reports > Live via the new grouped side menu
      await page.getByRole('link', { name: 'Live' }).click()

      // #1: Cash payment AND dispensed drug appear (not "Nothing yet today", not 0)
      await expect(page.getByText(/Nothing yet today/i)).toHaveCount(0)
      await expect(page.getByText(/Cashier: Cash 2,500 XAF/)).toBeVisible({
        timeout: 15_000,
      })
      // Historical fixtures without an origin remain explicitly reviewable.
      await page
        .getByRole('button', {
          name: /Review \d+ events without computer attribution/,
        })
        .click()
      // #8: Singular wording and product name
      await expect(
        page.getByText(/Gave out 1 Paracetamol 500 mg/i),
      ).toBeVisible({ timeout: 10_000 })
      await page.getByRole('dialog').getByText('Close', { exact: true }).click()
      await expect(page.getByText(/1 open request\b/i).first()).toBeVisible()

      // Compare amount with Reports > Money
      await page.getByRole('link', { name: 'Day reports' }).click()
      await expect(page.getByText('2,500').first()).toBeVisible({
        timeout: 10_000,
      })

      // #8: Stock checks shows capitalized "Lost", not lowercase "lost"
      await page.getByRole('link', { name: 'Stock checks' }).click()
      await expect(page.getByText('Lost', { exact: true }).first()).toBeVisible(
        { timeout: 10_000 },
      )

      // #6: Product history as Viewer hides "Send out stock" and "Back to Stock" goes to Reports > Stock
      await page.getByRole('link', { name: 'Stock', exact: true }).click()
      const stockSearch = page.getByRole('combobox').first()
      await expect(stockSearch).toBeVisible({ timeout: 10_000 })
      await stockSearch.click()
      await stockSearch.fill('Paracetamol')
      await page
        .getByRole('option', { name: /Paracetamol 500 mg/i })
        .first()
        .click()
      await expect(
        page.getByRole('heading', { name: /Paracetamol 500 mg/i }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        page.getByRole('button', { name: /Send out stock/i }),
      ).toHaveCount(0)
      await page.getByRole('button', { name: /Back to Stock/i }).click()
      await expect(page).toHaveURL(new RegExp(`/h/${code}/reports/stock$`))
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
