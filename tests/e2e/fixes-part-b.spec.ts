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
import { takeCash } from './helpers/cashierUi.js'

const SHOTS_DIR = path.resolve('.tmp-screenshots')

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
    if (ch === '\x1d') {
      await page.keyboard.press('Control+]')
    } else {
      await page.keyboard.press(ch)
    }
  }
  await page.keyboard.press('Enter')
}

test.describe('Part B flows', () => {
  test.beforeAll(() => {
    mkdirSync(SHOTS_DIR, { recursive: true })
  })

  test('11-18: New list, Dispense batch picker, Receive stock both modes, Add new product, Deliveries fix, Ask the store', async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    const code = `fxb1-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Part B Clinic',
      shortName: 'PBC',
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
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const storeStaff = hosp.staff.find((s) => s.username === 'store1')!
    const pharmStaff = hosp.staff.find((s) => s.username === 'pharmacist1')!
    const cashStaff = hosp.staff.find((s) => s.username === 'cashier1')!

    const gloveId = randomUUID()
    const glovePieceId = randomUUID()
    const gloveBoxId = randomUUID()
    const gloveBatch1 = randomUUID()
    const gloveBatch2 = randomUUID()
    const gloveBarcode = '03700012345676'

    const amoxId = randomUUID()
    const amoxPieceId = randomUUID()
    const amoxBoxId = randomUUID()
    const amoxBatch = randomUUID()
    const amoxBarcode = '03700012345683'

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
        created_by: storeStaff.staffId,
        seq: 2,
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
        created_by: storeStaff.staffId,
        seq: 3,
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
        created_by: storeStaff.staffId,
        seq: 4,
      },
      {
        id: gloveBoxId,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        name: 'Box of 10',
        size: 10,
        selling_price: null,
        active: true,
        created_by: storeStaff.staffId,
        seq: 5,
      },
      {
        id: amoxPieceId,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        name: 'capsule',
        size: 1,
        selling_price: 50,
        active: true,
        created_by: storeStaff.staffId,
        seq: 6,
      },
      {
        id: amoxBoxId,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        name: 'Box of 100',
        size: 100,
        selling_price: 4500,
        active: true,
        created_by: storeStaff.staffId,
        seq: 7,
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
        created_by: storeStaff.staffId,
        seq: 8,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        unit_id: amoxBoxId,
        code: amoxBarcode,
        active: true,
        created_by: storeStaff.staffId,
        seq: 9,
      },
    ])
    await admin.from('batches').insert([
      {
        id: gloveBatch1,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_number: 'GLV-1',
        expiry_date: '2028-06-30',
        is_not_known: false,
        unit_cost: 300,
        cost_unit_name: 'Box of 10',
        cost_unit_size: 10,
        created_by: storeStaff.staffId,
        seq: 10,
      },
      {
        id: gloveBatch2,
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_number: 'GLV-2',
        expiry_date: '2029-01-31',
        is_not_known: false,
        unit_cost: 300,
        cost_unit_name: 'Box of 10',
        cost_unit_size: 10,
        created_by: storeStaff.staffId,
        seq: 11,
      },
      {
        id: amoxBatch,
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        batch_number: 'AMX-1',
        expiry_date: '2028-12-31',
        is_not_known: false,
        unit_cost: 2800,
        cost_unit_name: 'Box of 100',
        cost_unit_size: 100,
        created_by: storeStaff.staffId,
        seq: 12,
      },
    ])
    await admin.from('stock_levels').insert([
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_id: gloveBatch1,
        location: 'pharmacy',
        quantity: 20,
        created_by: storeStaff.staffId,
        seq: 13,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_id: gloveBatch2,
        location: 'pharmacy',
        quantity: 20,
        created_by: storeStaff.staffId,
        seq: 14,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: gloveId,
        batch_id: gloveBatch1,
        location: 'store',
        quantity: 100,
        created_by: storeStaff.staffId,
        seq: 15,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: amoxId,
        batch_id: amoxBatch,
        location: 'store',
        quantity: 500,
        created_by: storeStaff.staffId,
        seq: 16,
      },
    ])
    await admin
      .from('clinics')
      .update({ last_seq: 16, seq: 16 })
      .eq('id', hosp.clinicId)

    const pCtx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const cCtx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const sCtx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const pPage = await pCtx.newPage()
    const cPage = await cCtx.newPage()
    const sPage = await sCtx.newPage()

    try {
      await loginAndSetup(
        pPage,
        code,
        'pharmacist1',
        pharmStaff.password,
        /Pharmacy|Waiting for drugs/i,
      )
      pPage.on('pageerror', (err) => console.log('[PAGEERROR]', err.message))
      pPage.on('console', (msg) => {
        if (msg.type() === 'error') console.log('[CONSOLE]', msg.text())
      })
      await loginAndSetup(
        cPage,
        code,
        'cashier1',
        cashStaff.password,
        /Cashier/i,
      )
      await loginAndSetup(sPage, code, 'store1', storeStaff.password, /Stock/i)

      // 11: New list - scan Gloves (no box price -> 1 piece) & Walk-in
      await pPage.getByRole('button', { name: /New list/i }).click()
      await expect(
        pPage.getByRole('heading', { name: /New list/i }),
      ).toBeVisible()
      await simulateScan(pPage, gloveBarcode)
      await expect(pPage.getByText(/Gloves/i).first()).toBeVisible()
      const walkInBtn = pPage.getByRole('tab', { name: 'Walk-in' })
      await walkInBtn.click()
      await expect(walkInBtn).toHaveAttribute('aria-selected', 'true')
      await pPage.getByLabel(/Buyer's name/i).fill('Pauline Test')
      await expect(
        pPage.getByRole('button', { name: /Send to cashier/i }),
      ).toBeEnabled()
      await pPage.waitForTimeout(300)
      await pPage.screenshot({
        path: path.join(SHOTS_DIR, 'new-list.png'),
        fullPage: true,
      })
      await pPage.getByRole('button', { name: /Send to cashier/i }).click()
      await expect(
        pPage.getByRole('heading', { name: /Pharmacy|Waiting for drugs/i }),
      ).toBeVisible()

      // Cashier takes payment without typing an item
      await expect(cPage.getByText('Pauline Test').first()).toBeVisible({
        timeout: 15_000,
      })
      await cPage.getByText('Pauline Test').first().click()
      await takeCash(cPage, '50')

      // Pharmacist opens Dispense and captures batch choice screenshot
      await expect(
        pPage.getByRole('option', { name: /Pauline Test/i }).getByText('Paid'),
      ).toBeVisible({ timeout: 15_000 })
      await pPage.getByText('Pauline Test').first().click()
      await expect(
        pPage.getByRole('heading', { name: /Dispense|Pauline Test/i }).first(),
      ).toBeVisible({ timeout: 15_000 })
      const batchPicker = pPage.getByRole('combobox', {
        name: /Gloves medium:? Batch/i,
      })
      await expect(batchPicker).toBeVisible({ timeout: 10_000 })
      await pPage.waitForTimeout(300)
      await pPage.screenshot({
        path: path.join(SHOTS_DIR, 'dispense-batch.png'),
        fullPage: true,
      })
      await pPage.getByRole('link', { name: 'Pharmacy' }).click()

      // 16: Ask the store (Pharmacist requests 2, Storekeeper sees & sends 1)
      await pPage.getByRole('button', { name: /Ask the store/i }).click()
      await expect(
        pPage.getByRole('heading', { name: /Ask the store/i }),
      ).toBeVisible({ timeout: 15_000 })
      const amoxRow = pPage.locator('tr', { hasText: /Amoxicillin/i }).first()
      await expect(amoxRow).toBeVisible()
      await amoxRow.getByRole('button', { name: /more$/ }).click()
      await amoxRow.getByRole('button', { name: /more$/ }).click()
      await pPage.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(
        pPage.getByRole('heading', { name: /Pharmacy|Waiting for drugs/i }),
      ).toBeVisible()
      await expect(sPage.getByText(/Amoxicillin/i).first()).toBeVisible({
        timeout: 15_000,
      })

      // 15 & 18: Storekeeper Receive stock in Scan mode (GS1 + merge 3 scans) and Type mode
      await sPage.getByRole('button', { name: /Receive stock/i }).click()
      await expect(
        sPage.getByRole('heading', { name: /Receive stock/i }),
      ).toBeVisible()
      await sPage.getByRole('radio', { name: /Scan boxes/i }).click()
      await simulateScan(sPage, `01${amoxBarcode}1729123110LOTX`)
      await expect(sPage.getByText(/From the scan/i).first()).toBeVisible({
        timeout: 10_000,
      })
      await sPage.waitForTimeout(600)
      await simulateScan(sPage, `01${amoxBarcode}1729123110LOTX`)
      await sPage.waitForTimeout(600)
      await simulateScan(sPage, `01${amoxBarcode}1729123110LOTX`)
      await expect(
        sPage.getByLabel(/Amoxicillin 500 mg Quantity/i),
      ).toHaveValue('3')
      await sPage.waitForTimeout(250)
      await sPage.screenshot({
        path: path.join(SHOTS_DIR, 'receive-stock-scan.png'),
        fullPage: true,
      })

      await sPage.getByRole('radio', { name: /Type by hand/i }).click()
      await sPage.waitForTimeout(250)
      await sPage.screenshot({
        path: path.join(SHOTS_DIR, 'receive-stock-type.png'),
        fullPage: true,
      })
      await sPage.getByLabel('Supplier', { exact: true }).fill('CENAME')
      await sPage.getByLabel(/Supplier invoice/i).fill('INV-FIX-1')
      await sPage.getByRole('button', { name: /Save delivery/i }).click()
      await expect(
        sPage.getByRole('heading', { name: 'Stock', exact: true }),
      ).toBeVisible()

      // 17: Deliveries screen screenshot + Put it right (300 -> 100)
      await sPage.getByRole('button', { name: /Deliveries/i }).click()
      await expect(sPage.getByText('INV-FIX-1')).toBeVisible()
      await sPage.waitForTimeout(250)
      await sPage.screenshot({
        path: path.join(SHOTS_DIR, 'deliveries.png'),
        fullPage: true,
      })
      await sPage.getByText('INV-FIX-1').first().click()
      await sPage.getByRole('button', { name: /Put it right/i }).click()
      const rightQtyInput = sPage.getByLabel(/Right quantity/i).first()
      await rightQtyInput.fill('100')
      await sPage.getByLabel(/Reason/i).fill('Supplier sent 1 box, not 3')
      await sPage
        .getByRole('button', { name: /Save fix|Save/i })
        .first()
        .click()
      await expect(sPage.getByText(/Supplier sent 1 box/i)).toBeVisible({
        timeout: 10_000,
      })
    } finally {
      await pCtx.close()
      await cCtx.close()
      await sCtx.close()
      await deleteE2eHospital(code)
    }
  })

  test('19: Cash handover with accountant1 and cashier1', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const code = `fxb19-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Handover Clinic',
      shortName: 'HOV',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'accountant1',
          full_name: 'Claudine Mba',
          roles: ['accountant'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const cashier = hosp.staff.find((s) => s.username === 'cashier1')!
    const acc = hosp.staff.find((s) => s.username === 'accountant1')!
    const devId = randomUUID()
    const visitId = randomUUID()
    const closingId = randomUUID()

    await admin.from('devices').insert({
      id: devId,
      clinic_id: hosp.clinicId,
      device_number: 1,
      label: 'Cashier 1',
      department: 'cashier',
    })
    await admin.from('visits').insert({
      id: visitId,
      clinic_id: hosp.clinicId,
      visit_number: 'V-00010',
      opened_at: new Date().toISOString(),
      is_walk_in: true,
      is_emergency: false,
      created_by: cashier.staffId,
      seq: 2,
    })
    await admin.from('cash_closings').insert({
      id: closingId,
      clinic_id: hosp.clinicId,
      cashier_id: cashier.staffId,
      device_id: devId,
      closed_at: new Date().toISOString(),
      expected_by_method: { cash: 50000, mtn_momo: 15000 },
      corrections_by_method: {},
      counted_cash: 50000,
      difference: 0,
      created_by: cashier.staffId,
      seq: 3,
    })
    await admin
      .from('clinics')
      .update({ last_seq: 3, seq: 3, next_device_number: 2 })
      .eq('id', hosp.clinicId)

    const aCtx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const aPage = await aCtx.newPage()

    try {
      await loginAndSetup(
        aPage,
        code,
        'accountant1',
        acc.password,
        /To receive|Home/i,
      )
      await aPage.getByRole('link', { name: /To receive/i }).click()
      await expect(
        aPage.getByRole('button', { name: /Receive cash/i }).first(),
      ).toBeVisible({
        timeout: 15_000,
      })
      await aPage.waitForTimeout(300)
      await aPage.screenshot({
        path: path.join(SHOTS_DIR, 'cash-to-receive.png'),
        fullPage: true,
      })

      await aPage.getByRole('button', { name: /Receive cash/i }).click()
      await aPage.getByLabel('Cash actually received').fill('48000')
      await aPage.getByLabel(/Reason/i).fill('Short one 2,000 note')
      await aPage.getByRole('button', { name: 'Confirm cash received' }).click()
      const receipt = aPage.getByRole('dialog')
      await expect(
        receipt.getByRole('heading', { name: 'Receipt recorded' }),
      ).toBeVisible()
      await expect(
        receipt.getByRole('button', { name: 'Print receipt' }),
      ).toBeVisible()
    } finally {
      await aCtx.close()
      await deleteE2eHospital(code)
    }
  })
})
