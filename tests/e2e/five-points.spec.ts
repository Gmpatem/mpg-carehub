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

async function simulateScan(page: Page, raw: string) {
  for (const ch of raw) {
    await page.keyboard.press(ch)
  }
  await page.keyboard.press('Enter')
}

test.describe('Five follow-up points (TDD/E2E)', () => {
  test('Points 1-4: Dispense scan unit & checked state, unit choice, New patient row, and 1366x768 fit', async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    const code = `fp5-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Five Points Clinic',
      shortName: 'FPC',
      staffSpecs: [
        {
          username: 'pharmacist1',
          full_name: 'Joseph Tabi',
          roles: ['pharmacist'],
          must_change_password: false,
        },
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const pharm = hosp.staff.find((s) => s.username === 'pharmacist1')!
    const cash = hosp.staff.find((s) => s.username === 'cashier1')!

    const gloveId = randomUUID()
    const glovePieceId = randomUUID()
    const gloveBoxId = randomUUID()
    const gloveBatchId = randomUUID()
    const gloveBarcode = '03700012345676'

    const amoxId = randomUUID()
    const amoxPieceId = randomUUID()
    const amoxBoxId = randomUUID()
    const amoxBatchId = randomUUID()
    const amoxBarcode = '03700012345683'

    const longDrugId = randomUUID()
    const longPieceId = randomUUID()
    const longBoxId = randomUUID()
    const longBatchId = randomUUID()
    const longBarcode = '03700012345706'

    const unpricedId = randomUUID()
    const unpricedPieceId = randomUUID()
    const unpricedBatchId = randomUUID()
    const unpricedBarcode = '03700012345713'

    const roomSvcId = randomUUID()
    const patientId = randomUUID()
    const admittedVisitId = randomUUID()
    const stayId = randomUUID()

    await admin.from('services').insert({
      id: roomSvcId,
      clinic_id: hosp.clinicId,
      name: 'Shared ward',
      category: 'room',
      price: 5000,
      active: true,
      created_by: cash.staffId,
      seq: 2,
    })
    await admin.from('products').insert([
      {
        id: gloveId,
        clinic_id: hosp.clinicId,
        name: 'Gloves',
        strength: 'medium',
        form: 'piece',
        category: 'Supply',
        smallest_unit_name: 'piece',
        low_stock_level: 10,
        active: true,
        created_by: pharm.staffId,
        seq: 3,
      },
      {
        id: amoxId,
        clinic_id: hosp.clinicId,
        name: 'Amoxicillin',
        strength: '500 mg',
        form: 'capsule',
        category: 'Medicine',
        smallest_unit_name: 'capsule',
        low_stock_level: 20,
        active: true,
        created_by: pharm.staffId,
        seq: 4,
      },
      {
        id: longDrugId,
        clinic_id: hosp.clinicId,
        name: 'Artemether-lumefantrine',
        strength: '80/480 mg',
        form: 'tablet',
        category: 'Medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 20,
        active: true,
        created_by: pharm.staffId,
        seq: 5,
      },
      {
        id: unpricedId,
        clinic_id: hosp.clinicId,
        name: 'Oral rehydration salts',
        strength: '20.5 g',
        form: 'sachet',
        category: 'Medicine',
        smallest_unit_name: 'sachet',
        low_stock_level: 10,
        active: true,
        created_by: pharm.staffId,
        seq: 6,
      },
    ])
    await admin.from('product_units').insert([
      {
        id: glovePieceId,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        name: 'piece',
        size: 1,
        selling_price: 50,
        active: true,
        created_by: pharm.staffId,
        seq: 7,
      },
      {
        id: gloveBoxId,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        name: 'Box of 10',
        size: 10,
        selling_price: null,
        active: true,
        created_by: pharm.staffId,
        seq: 8,
      },
      {
        id: amoxPieceId,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        name: 'capsule',
        size: 1,
        selling_price: 50,
        active: true,
        created_by: pharm.staffId,
        seq: 9,
      },
      {
        id: amoxBoxId,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        name: 'Box of 100',
        size: 100,
        selling_price: 4500,
        active: true,
        created_by: pharm.staffId,
        seq: 10,
      },
      {
        id: longPieceId,
        clinic_id: hosp.clinicId,
        product_id: longDrugId,
        name: 'tablet',
        size: 1,
        selling_price: 100,
        active: true,
        created_by: pharm.staffId,
        seq: 11,
      },
      {
        id: longBoxId,
        clinic_id: hosp.clinicId,
        product_id: longDrugId,
        name: 'Box of 24',
        size: 24,
        selling_price: 2000,
        active: true,
        created_by: pharm.staffId,
        seq: 12,
      },
      {
        id: unpricedPieceId,
        clinic_id: hosp.clinicId,
        product_id: unpricedId,
        name: 'sachet',
        size: 1,
        selling_price: null,
        active: true,
        created_by: pharm.staffId,
        seq: 13,
      },
    ])
    await admin.from('product_barcodes').insert([
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        unit_id: gloveBoxId,
        code: gloveBarcode,
        active: true,
        created_by: pharm.staffId,
        seq: 14,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        unit_id: amoxBoxId,
        code: amoxBarcode,
        active: true,
        created_by: pharm.staffId,
        seq: 15,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: longDrugId,
        unit_id: longBoxId,
        code: longBarcode,
        active: true,
        created_by: pharm.staffId,
        seq: 16,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: unpricedId,
        unit_id: unpricedPieceId,
        code: unpricedBarcode,
        active: true,
        created_by: pharm.staffId,
        seq: 17,
      },
    ])
    await admin.from('batches').insert([
      {
        id: gloveBatchId,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_number: 'GLV-1',
        expiry_date: '2028-06-30',
        is_not_known: false,
        created_by: pharm.staffId,
        seq: 18,
      },
      {
        id: amoxBatchId,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        batch_number: 'AMX-1',
        expiry_date: '2028-12-31',
        is_not_known: false,
        created_by: pharm.staffId,
        seq: 19,
      },
      {
        id: longBatchId,
        clinic_id: hosp.clinicId,
        product_id: longDrugId,
        batch_number: 'AL-LONG-1',
        expiry_date: '2028-09-30',
        is_not_known: false,
        created_by: pharm.staffId,
        seq: 20,
      },
      {
        id: unpricedBatchId,
        clinic_id: hosp.clinicId,
        product_id: unpricedId,
        batch_number: 'ORS-1',
        expiry_date: '2028-09-30',
        is_not_known: false,
        created_by: pharm.staffId,
        seq: 21,
      },
    ])
    await admin.from('stock_levels').insert([
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_id: gloveBatchId,
        location: 'pharmacy',
        quantity: 50,
        created_by: pharm.staffId,
        seq: 22,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        batch_id: amoxBatchId,
        location: 'pharmacy',
        quantity: 200,
        created_by: pharm.staffId,
        seq: 23,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: longDrugId,
        batch_id: longBatchId,
        location: 'pharmacy',
        quantity: 48,
        created_by: pharm.staffId,
        seq: 24,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: unpricedId,
        batch_id: unpricedBatchId,
        location: 'pharmacy',
        quantity: 30,
        created_by: pharm.staffId,
        seq: 25,
      },
    ])
    await admin.from('patients').insert({
      id: patientId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-00010',
      full_name: 'Martha Ndi',
      sex: 'female',
      is_unknown_patient: false,
      created_by: cash.staffId,
      seq: 26,
    })
    const admittedAt = new Date(Date.now() - 3600_000).toISOString()
    await admin.from('visits').insert({
      id: admittedVisitId,
      clinic_id: hosp.clinicId,
      visit_number: 'V-00010',
      patient_id: patientId,
      opened_at: admittedAt,
      admitted_at: admittedAt,
      is_walk_in: false,
      is_emergency: false,
      created_by: cash.staffId,
      seq: 27,
    })
    await admin.from('bed_stays').insert({
      id: stayId,
      clinic_id: hosp.clinicId,
      visit_id: admittedVisitId,
      room_service_id: roomSvcId,
      bed_label: 'Bed 1',
      rate: 5000,
      started_at: admittedAt,
      created_by: cash.staffId,
      seq: 28,
    })
    await admin
      .from('clinics')
      .update({
        last_seq: 28,
        seq: 28,
        next_patient_seq: 11,
        next_visit_seq: 11,
      })
      .eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()

    try {
      await loginAndSetup(
        page,
        code,
        'pharmacist1',
        pharm.password,
        /Waiting for drugs/i,
      )

      // Point 3: New list -> Patient -> New patient stays visible inside dropdown
      await page.getByRole('button', { name: /New list/i }).click()
      await page.getByRole('radio', { name: 'Patient' }).click()
      const patSearch = page.getByLabel(/Find a patient/i)
      await patSearch.fill('NobodyHereXYZ')
      const listbox = page.getByRole('listbox')
      await expect(listbox.getByText(/No patients match/i)).toBeVisible()
      await expect(
        listbox.getByRole('button', { name: /New patient/i }),
      ).toBeVisible()
      await patSearch.fill('Martha')
      await expect(listbox.getByText('Martha Ndi')).toBeVisible()
      const lastItem = listbox.locator('li').last()
      await expect(
        lastItem.getByRole('button', { name: /New patient/i }),
      ).toBeVisible()
      await page.getByRole('button', { name: /Cancel/i }).click()

      // Points 1 & 2 (Emergency): scan glove box -> 1 piece, 50 XAF, counts as scanned
      await page.getByRole('button', { name: /Emergency/i }).click()
      await page
        .getByRole('button', { name: /Open as unknown patient/i })
        .click()
      await expect(page.getByText(/No drugs yet/i)).toBeVisible()

      // Scan unpriced drug -> shows Price needed, panel status never says Paid
      await simulateScan(page, unpricedBarcode)
      await expect(page.getByText(/Price needed/i).first()).toBeVisible()
      await expect(
        page.locator('[data-slot="side-panel"] [data-slot="status"]'),
      ).toHaveText('Price needed')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()

      // Scan glove box (no box price -> 1 piece at 50)
      await simulateScan(page, gloveBarcode)
      await expect(page.getByText(/Gloves medium/i).first()).toBeVisible()
      await expect(page.getByText('50 XAF')).toBeVisible()
      await expect(
        page.locator('[data-slot="side-panel"] [data-slot="status"]'),
      ).toHaveText('Unpaid')
      await page.getByRole('button', { name: /Save and give out/i }).click()
      // Must NOT show "Not scanned" dialog (Point 2)
      await expect(page.getByText(/Not scanned/i)).toHaveCount(0)
      await expect(page.getByText('Everything is given out.')).toBeVisible({
        timeout: 10_000,
      })

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('stock_levels')
              .select('quantity')
              .eq('batch_id', gloveBatchId)
              .eq('location', 'pharmacy')
              .single()
            return data?.quantity
          },
          { timeout: 15_000 },
        )
        .toBe(49)

      // Check emergency bill item price = 50
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('bill_items')
              .select('unit_price, quantity, unit_size')
              .eq('product_id', gloveId)
              .single()
            return data
          },
          { timeout: 15_000 },
        )
        .toMatchObject({ unit_price: 50, quantity: 1, unit_size: 1 })

      // Points 1, 2 & 4 (Admitted): switch gloves to Box of 10, scan capsule box (100), check 1366x768 fit
      await page.getByRole('link', { name: 'Admitted' }).click()
      await page.getByText('Martha Ndi').click()
      await expect(
        page.getByRole('heading', { name: 'Martha Ndi' }),
      ).toBeVisible({ timeout: 15_000 })

      // Scan long drug name first to verify 1366x768 fit (Point 4)
      await simulateScan(page, longBarcode)
      await expect(
        page.getByText(/Artemether-lumefantrine/i).first(),
      ).toBeVisible()
      await page.waitForTimeout(200)
      const fitCheck = await page.evaluate(() => {
        const container = document.querySelector(
          '[data-slot="table-container"]',
        )
        const plusBtn = container?.querySelector('button[aria-label="+"]')
        if (!container || !plusBtn) return null
        const cRect = container.getBoundingClientRect()
        const bRect = plusBtn.getBoundingClientRect()
        return {
          plusRight: bRect.right,
          containerRight: cRect.right,
          scrollWidth: container.scrollWidth,
          clientWidth: container.clientWidth,
        }
      })
      expect(fitCheck).not.toBeNull()
      expect(fitCheck!.plusRight).toBeLessThanOrEqual(
        fitCheck!.containerRight + 1,
      )

      // Scan glove box -> switch unit choice to Box of 10 -> 10 gloves leave
      await page.waitForTimeout(550)
      await simulateScan(page, gloveBarcode)
      const gloveUnitTrigger = page.getByRole('combobox', {
        name: /Gloves medium Unit/i,
      })
      await gloveUnitTrigger.click()
      await page.getByRole('option', { name: /Box of 10/i }).click()

      // Scan capsule box (has box price 4500) -> 100 capsules leave & price 4500
      await page.waitForTimeout(550)
      await simulateScan(page, amoxBarcode)
      await expect(page.getByText(/Amoxicillin/i).first()).toBeVisible()

      await page.getByRole('button', { name: /Save and give out/i }).click()
      await expect(page.getByText(/Not scanned/i)).toHaveCount(0)

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('stock_levels')
              .select('quantity')
              .eq('batch_id', gloveBatchId)
              .eq('location', 'pharmacy')
              .single()
            return data?.quantity
          },
          { timeout: 15_000 },
        )
        .toBe(39)

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('stock_levels')
              .select('quantity')
              .eq('batch_id', amoxBatchId)
              .eq('location', 'pharmacy')
              .single()
            return data?.quantity
          },
          { timeout: 15_000 },
        )
        .toBe(100)

      const { data: amoxBill } = await admin
        .from('bill_items')
        .select('unit_price, quantity, unit_size')
        .eq('visit_id', admittedVisitId)
        .eq('product_id', amoxId)
        .single()
      expect(amoxBill).toMatchObject({
        unit_price: 4500,
        quantity: 1,
        unit_size: 100,
      })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
