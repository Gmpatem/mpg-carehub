import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const RAW_KEY_RE =
  /\b(?:bill|cashier|pharmacy|inventory|reports|settings|common|notifications|home|kinds|groups)\.[a-z][a-zA-Z0-9_.]*\b|\b(?:stock_below_zero|overpaid|clock_wrong|payment_changed_twice|cash_confirmed_twice|transfer_confirmed_twice|mobile_money_and_cash|price_needed|waiting_chip)\b|\b20\d{2}-\d{2}-\d{2}\b/

async function assertNoCodeWords(page: Page, context: string) {
  const text = await page.locator('body').innerText()
  const match = text.match(RAW_KEY_RE)
  expect(match, `Raw code word "${match?.[0]}" found on ${context}`).toBeNull()
}

test.describe('PR #12 fixes verification', () => {
  test.setTimeout(180_000)

  test('covers #1, #6, #7, #8, #10, #11, #13, #14, #15, #16, #17', async ({
    browser,
  }) => {
    const code = `pr12e-${Date.now().toString(36)}`
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code,
      name: 'PR12 Clinic',
      shortName: 'P12',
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
    const ctxCashPhone = await browser.newContext({
      viewport: { width: 390, height: 844 },
    })
    const ctxStorePhone = await browser.newContext({
      viewport: { width: 390, height: 844 },
    })
    const ctxDir = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })

    try {
      const pw = (u: string) =>
        hosp.staff.find((s) => s.username === u)!.password
      const idOf = (u: string) =>
        hosp.staff.find((s) => s.username === u)!.staffId
      const nowIso = new Date().toISOString()

      // Seed: 1 service, 2 products (one priced 1500), 1 unpriced bill item, 1 closing (expected 5000, counted 4900),
      // 1 handover by accountant, 1 open issue (stock_below_zero), 1 pharmacy shift + dispense (vial),
      // 1 queued product edit price list ("Queued from product edit").
      const prod1 = crypto.randomUUID()
      const unit1 = crypto.randomUUID()
      const prod2 = crypto.randomUUID()
      const unit2 = crypto.randomUUID()
      const patId = crypto.randomUUID()
      const visitUnpriced = crypto.randomUUID()
      const billItemUnpriced = crypto.randomUUID()
      const devCash = crypto.randomUUID()
      const devPharm = crypto.randomUUID()
      const closingId = crypto.randomUUID()
      const pShiftId = crypto.randomUUID()

      await admin.from('devices').insert([
        {
          id: devCash,
          clinic_id: hosp.clinicId,
          device_number: 50,
          label: 'Seed Cash',
          department: 'cashier',
          last_seen: nowIso,
          seq: 10,
        },
        {
          id: devPharm,
          clinic_id: hosp.clinicId,
          device_number: 51,
          label: 'Seed Pharm',
          department: 'pharmacy',
          last_seen: nowIso,
          seq: 11,
        },
      ])

      await admin.from('products').insert([
        {
          id: prod1,
          clinic_id: hosp.clinicId,
          name: 'Amoxicillin',
          strength: '500 mg',
          form: 'vial',
          category: 'antibiotic',
          smallest_unit_name: 'vial',
          low_stock_level: 5,
          active: true,
          created_by: idOf('admin1'),
          seq: 20,
        },
        {
          id: prod2,
          clinic_id: hosp.clinicId,
          name: 'Paracetamol',
          strength: '500 mg',
          form: 'tablet',
          category: 'pain',
          smallest_unit_name: 'tablet',
          low_stock_level: 10,
          active: true,
          created_by: idOf('admin1'),
          seq: 21,
        },
      ])
      await admin.from('product_units').insert([
        {
          id: unit1,
          clinic_id: hosp.clinicId,
          product_id: prod1,
          name: 'vial',
          size: 1,
          selling_price: 1500,
          active: true,
          created_by: idOf('admin1'),
          seq: 22,
        },
        {
          id: unit2,
          clinic_id: hosp.clinicId,
          product_id: prod2,
          name: 'tablet',
          size: 1,
          selling_price: 50,
          active: true,
          created_by: idOf('admin1'),
          seq: 23,
        },
      ])
      const pErr = (
        await admin.from('patients').insert({
          id: patId,
          clinic_id: hosp.clinicId,
          patient_number: 'P-9001',
          full_name: 'Alice Fon',
          sex: 'female',
          is_unknown_patient: false,
          created_by: idOf('cashier1'),
          seq: 24,
        })
      ).error
      if (pErr) throw pErr
      const vErr = (
        await admin.from('visits').insert({
          id: visitUnpriced,
          clinic_id: hosp.clinicId,
          patient_id: patId,
          visit_number: 'V-9001',
          is_walk_in: false,
          is_emergency: false,
          opened_at: nowIso,
          created_by: idOf('cashier1'),
          seq: 25,
        })
      ).error
      if (vErr) throw vErr
      const biErr = (
        await admin.from('bill_items').insert({
          id: billItemUnpriced,
          clinic_id: hosp.clinicId,
          visit_id: visitUnpriced,
          kind: 'product',
          product_id: prod1,
          name: 'Amoxicillin 500 mg',
          unit_name: 'vial',
          unit_size: 1,
          quantity: 1,
          unit_price: null,
          amount: null,
          given_at: nowIso,
          created_by: idOf('pharmacist1'),
          created_at: nowIso,
          seq: 26,
        })
      ).error
      if (biErr) throw biErr
      await admin.from('cash_closings').insert({
        id: closingId,
        clinic_id: hosp.clinicId,
        cashier_id: idOf('cashier1'),
        device_id: devCash,
        closed_at: nowIso,
        expected_by_method: { cash: 5000 },
        corrections_by_method: {},
        counted_cash: 4900,
        difference: -100,
        note: 'Short 100',
        created_by: idOf('cashier1'),
        created_at: nowIso,
        seq: 27,
      })
      await admin.from('cash_handovers').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        closing_id: closingId,
        amount_received: 4900,
        difference: -100,
        difference_reason: 'Short 100',
        received_by: idOf('accountant1'),
        received_at: nowIso,
        created_by: idOf('accountant1'),
        created_at: nowIso,
        seq: 28,
      })
      await admin.from('issues').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        kind: 'stock_below_zero',
        record_id: prod1,
        details: { product_name: 'Amoxicillin' },
        created_by: idOf('pharmacist1'),
        created_at: nowIso,
        seq: 29,
      })
      const psErr = (
        await admin.from('pharmacy_shifts').insert({
          id: pShiftId,
          clinic_id: hosp.clinicId,
          pharmacist_id: idOf('pharmacist1'),
          device_id: devPharm,
          period_from: new Date(Date.now() - 3600_000).toISOString(),
          closed_at: nowIso,
          note: 'Shift done',
          created_by: idOf('pharmacist1'),
          created_at: nowIso,
          seq: 30,
        })
      ).error
      if (psErr) throw psErr
      const dErr = (
        await admin.from('dispenses').insert({
          id: crypto.randomUUID(),
          clinic_id: hosp.clinicId,
          visit_id: visitUnpriced,
          bill_item_id: billItemUnpriced,
          quantity: 2,
          kind: 'dispense',
          given_at: new Date(Date.now() - 600_000).toISOString(),
          created_by: idOf('pharmacist1'),
          created_at: new Date(Date.now() - 600_000).toISOString(),
          seq: 31,
        })
      ).error
      if (dErr) throw dErr
      await admin.from('price_lists').insert({
        id: crypto.randomUUID(),
        clinic_id: hosp.clinicId,
        kind: 'prices',
        status: 'waiting',
        items: [
          {
            target_type: 'product_unit',
            target_id: unit2,
            name: 'Paracetamol 500 mg (tablet)',
            old_price: 50,
            new_price: 100,
          },
        ],
        note: 'Queued from product edit',
        entered_by: idOf('treasurer1'),
        entered_at: nowIso,
        server_entered_at: nowIso,
        created_by: idOf('treasurer1'),
        created_at: nowIso,
        seq: 32,
      })
      await admin
        .from('clinics')
        .update({ last_seq: 40 })
        .eq('id', hosp.clinicId)

      // --- ACCOUNTANT checks: #1, #7, #8, #10, #11, #14, #15, #17 ---
      const pAcc = await ctxAcc.newPage()
      await completeBrowserOnboarding(pAcc, {
        code,
        username: 'accountant1',
        password: pw('accountant1'),
        pin: '1234',
        computerName: 'Office 1',
      })
      // #14: Header says "Home", not "Reports"
      await expect(
        pAcc.getByRole('heading', { name: 'Home', level: 1 }),
      ).toBeVisible({ timeout: 20_000 })
      // #15: Follow Home -> Live. A handover does not make its receiver a cashier.
      await pAcc.getByRole('link', { name: 'Live', exact: true }).click()
      const cashierComputer = pAcc.getByRole('button', { name: /Seed Cash/ })
      await expect(
        cashierComputer.getByText('Grace Ndi', { exact: true }),
      ).toBeVisible()
      await expect(
        cashierComputer.getByText('Paul Mba', { exact: true }),
      ).toHaveCount(0)
      await cashierComputer.click()
      await expect(
        pAcc.getByRole('dialog').getByText('Grace Ndi', { exact: true }),
      ).toBeVisible()
      await expect(
        pAcc.getByRole('dialog').getByText('Paul Mba', { exact: true }),
      ).toHaveCount(0)
      await pAcc.getByRole('dialog').getByText('Close', { exact: true }).click()
      await pAcc.getByRole('link', { name: 'Home', exact: true }).click()
      await assertNoCodeWords(pAcc, 'Accountant Home EN')

      // #11: Closed shift bell shows counted cash (4,900), NOT expected (5,000)
      await pAcc.getByRole('button', { name: 'Notifications' }).click()
      const accBell = pAcc.locator('[data-slot="notification-panel"]')
      await expect(accBell).toBeVisible({ timeout: 10_000 })
      await expect(accBell.getByText(/4,900/)).toBeVisible()
      await expect(accBell.getByText(/5,000/)).toHaveCount(0)
      await assertNoCodeWords(pAcc, 'Accountant Bell EN')
      await pAcc.keyboard.press('Escape')

      // #7: Missing prices allows Accountant to Set price
      await pAcc
        .getByText(/Missing prices/i)
        .first()
        .click()
      await expect(
        pAcc.getByRole('button', { name: /Set price/i }).first(),
      ).toBeVisible({ timeout: 10_000 })

      // #14, #8, #1: Prices page header is "Prices", waiting row shows 100 + "Waits for a second yes", Tab+type replaces 1,500 -> 1900
      await pAcc.getByRole('button', { name: /Administration/i }).click()
      await pAcc.getByRole('link', { name: /^Prices$/i }).click()
      await expect(
        pAcc.getByRole('heading', { name: 'Prices', level: 1 }),
      ).toBeVisible({ timeout: 10_000 })
      // #8: The current price-list table translates legacy notes.
      await expect(
        pAcc.getByText(/Price changed from Prices table/i),
      ).toBeVisible()
      await expect(pAcc.getByText(/Waits for a second yes/i)).toBeVisible()
      await expect(pAcc.getByText('Queued from product edit')).toHaveCount(0)
      const amoxPrice = pAcc.getByRole('textbox', { name: 'Price 1' })
      await expect(amoxPrice).toHaveValue('1,500')
      await amoxPrice.focus()
      await pAcc.keyboard.type('1900')
      await expect(amoxPrice).toHaveValue('1900')

      // #17: Switch to French -> check Pharmacist shift report units & menu connection time not clipped
      await pAcc.getByRole('button', { name: /Paul Mba/i }).click()
      await pAcc.getByRole('radio', { name: 'Français' }).click()
      await pAcc.keyboard.press('Escape')
      const frConnTruncated = await pAcc
        .locator('[data-slot="side-menu"] button')
        .filter({ hasText: /En ligne/i })
        .first()
        .locator('span')
        .last()
        .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
      expect(frConnTruncated).toBe(false)
      await pAcc.goto(`/h/${code}/reports/closings?pharmacyShift=${pShiftId}`)
      await pAcc.getByRole('button', { name: /Paul Mba/i }).click()
      await typePin(pAcc, '1234')
      await expect(pAcc.getByText(/2 flacon/i)).toBeVisible({ timeout: 15_000 })
      await expect(pAcc.getByText(/\bvial\b/i)).toHaveCount(0)
      await assertNoCodeWords(pAcc, 'Accountant Pharmacy Shift FR')

      // #10: Director bell has NO stock_below_zero or raw ISO date
      const pDir = await ctxDir.newPage()
      await completeBrowserOnboarding(pDir, {
        code,
        username: 'admin1',
        password: pw('admin1'),
        pin: '1234',
        computerName: 'Dir 1',
      })
      await pDir.getByRole('button', { name: 'Notifications' }).click()
      const dirBell = pDir.locator('[data-slot="notification-panel"]')
      await expect(dirBell).toBeVisible({ timeout: 10_000 })
      await expect(dirBell.getByText(/Stock went below zero/i)).toBeVisible()
      await assertNoCodeWords(pDir, 'Director Bell EN')

      // #13 & #16: Cashier on 390px phone opens list first (not first bill) and unpriced bill says "Price needed"
      const pCash = await ctxCashPhone.newPage()
      await completeBrowserOnboarding(pCash, {
        code,
        username: 'cashier1',
        password: pw('cashier1'),
        pin: '1234',
        computerName: 'CashPhone',
      })
      await expect(pCash.getByText('Alice Fon')).toBeVisible({
        timeout: 15_000,
      })
      await expect(pCash.getByText(/Price needed/i).first()).toBeVisible()
      await expect(pCash.getByText(/This bill is paid/i)).toHaveCount(0)
      await assertNoCodeWords(pCash, 'Cashier Phone EN')

      // #16: Store on 390px phone -> Receive stock fits inside screen and cards don't overlap
      const pStore = await ctxStorePhone.newPage()
      await completeBrowserOnboarding(pStore, {
        code,
        username: 'store1',
        password: pw('store1'),
        pin: '1234',
        computerName: 'StorePhone',
      })
      await expect(
        pStore.getByRole('heading', { name: 'Stock', level: 1 }),
      ).toBeVisible({ timeout: 15_000 })
      const recvBox = await pStore
        .getByRole('button', { name: /Receive stock/i })
        .boundingBox()
      expect(recvBox).not.toBeNull()
      expect((recvBox?.x ?? 0) + (recvBox?.width ?? 0)).toBeLessThanOrEqual(392)
      const cardBoxes = await pStore
        .locator('[data-slot="table-body"] tr')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
      if (cardBoxes.length >= 2) {
        expect(cardBoxes[1].top).toBeGreaterThanOrEqual(cardBoxes[0].bottom - 1)
      }
    } finally {
      await ctxAcc.close()
      await ctxCashPhone.close()
      await ctxStorePhone.close()
      await ctxDir.close()
      await deleteE2eHospital(code)
    }
  })
})
