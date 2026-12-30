import { randomUUID } from 'node:crypto'
import { expect, test } from './helpers/artifactTest.js'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'
import {
  addBillItem,
  closeShift,
  goToPayment,
  itemSearchIn,
  linkBillToPatient,
  newBillForNewPatient,
  newBillPopup,
  openEmergency,
  openQueueBill,
  refundPayment,
  saveEmergency,
  startWalkInSale,
  takeCash,
} from './helpers/cashierUi.js'

test.describe('Stage 4: Cashier end-to-end flows', () => {
  test('regular bill, draft reload recovery, walk-in, emergency move, refund/correct, blank form, and offline close day', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Cashier Clinic',
      shortName: 'S4 Cashier',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'admin'],
          must_change_password: false,
        },
      ],
    })

    const admin = makeE2eAdminClient()
    const svcConsultId = randomUUID()
    const svcUnpricedId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()

    await admin.from('services').insert([
      {
        id: svcConsultId,
        clinic_id: hosp.clinicId,
        name: 'General Consultation',
        category: 'consultation',
        price: 5000,
        active: true,
        created_by: hosp.staff[0].staffId,
        seq: 10,
      },
      {
        id: svcUnpricedId,
        clinic_id: hosp.clinicId,
        name: 'Emergency Sutures',
        category: 'procedure',
        price: null,
        active: true,
        created_by: hosp.staff[0].staffId,
        seq: 11,
      },
    ])
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Paracetamol',
      strength: '500 mg',
      form: 'Tablet',
      category: 'Analgesic',
      smallest_unit_name: 'tablet',
      low_stock_level: 10,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 12,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'pack',
      size: 10,
      selling_price: 500,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 13,
    })
    await admin.from('clinics').update({ last_seq: 13 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()

    // Stub window.print so dialogs/flows never block headless Chromium and fire afterprint
    await page.addInitScript(() => {
      window.print = () => {
        ;(window as unknown as { __printCalls?: number }).__printCalls =
          ((window as unknown as { __printCalls?: number }).__printCalls ?? 0) +
          1
        window.setTimeout(() => {
          window.dispatchEvent(new Event('afterprint'))
        }, 50)
      }
    })

    try {
      // 1. Login, choose PIN, set up computer, arrive on Cashier home
      await page.goto(`/h/${code}/`)
      await page.getByLabel('Username').fill(hosp.staff[0].username)
      await page.getByLabel('Password').fill(hosp.staff[0].password)
      await page.getByRole('button', { name: /Log in/i }).click()

      await expect(
        page.getByText('Choose a PIN for this computer'),
      ).toBeVisible({ timeout: 20_000 })
      await typePin(page, '1234')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('1234')

      await expect(
        page.getByText('What is this computer mainly for?'),
      ).toBeVisible({ timeout: 20_000 })
      await page
        .getByRole('button', { name: /Continue without installing/i })
        .click()

      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible({
        timeout: 25_000,
      })

      // 2. Test blank paper form trigger on Cashier home
      await page.getByRole('button', { name: 'Print blank forms' }).click()
      await expect(page.getByText('PAPER BILL / FACTURE PAPIER')).toBeAttached()

      // 3. New bill (F2) -> register patient without leaving it
      const popup = await newBillForNewPatient(page, {
        name: 'Mary Enow',
        phone: '677112233',
        age: '32',
      })

      // 4. Add Consultation service (draft) -> reload to simulate power cut -> reopen via the unfinished bill
      await addBillItem(popup, 'General Consultation')
      await expect(popup.getByText('Draft saved locally')).toBeVisible()
      // Allow async IndexedDB draft write to settle before simulated power-cut reload
      await page.waitForTimeout(150)

      await page.reload()
      await expect(page.getByText('Grace Ndi')).toBeVisible({ timeout: 20_000 })
      await page.getByText('Grace Ndi').click()
      await typePin(page, '1234')

      const queue = page.locator('[data-slot="ws-queue"]')
      const unfinished = queue
        .getByRole('button')
        .filter({ hasText: 'Mary Enow' })
      await expect(unfinished).toBeVisible({ timeout: 15_000 })
      await expect(unfinished).toContainText('Not finished')
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('heading', { name: 'Unfinished bill' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Continue bill' }).click()
      await expect(
        newBillPopup(page).getByText('General Consultation').first(),
      ).toBeVisible()
      await expect(
        newBillPopup(page).getByText('Mary Enow').first(),
      ).toBeVisible()

      // 5. Take payment (F4) with cash 10,000 for 5,000 -> change 5,000 -> Payment saved
      await goToPayment(page)
      await page.getByLabel('Cash received').fill('10000')
      await expect(page.getByText('Change to give')).toBeVisible()
      await takeCash(page, '10000')
      await expect(page.getByText(/Receipt C1-00001/)).toBeVisible()

      // Wait for background sync to land on Supabase
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('payments')
              .select('receipt_number, amount')
              .eq('clinic_id', hosp.clinicId)
            return data?.length ?? 0
          },
          { timeout: 15_000 },
        )
        .toBe(1)

      // 6. Open Mary's bill and perform partial refund (1,000)
      await openQueueBill(page, 'Mary Enow')
      await refundPayment(page, '1000', 'Discount adjustment')
      await expect(page.locator('#root').getByText('C1-00002')).toBeVisible({
        timeout: 10_000,
      })

      // 7. Walk-in sale flow (only products)
      const walkIn = await startWalkInSale(page)
      await itemSearchIn(walkIn).fill('General Consultation')
      await expect(walkIn.getByText(/No service or drug matches/)).toBeVisible()
      await expect(
        page.getByRole('option', { name: /General Consultation/i }),
      ).toHaveCount(0)
      await addBillItem(walkIn, 'Paracetamol')
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await goToPayment(page)
      await takeCash(page, '500')
      // Verify no unfinished walk-in remains after paying
      await expect(queue.getByText('Not finished')).toHaveCount(0)

      // 8. Emergency flow -> save now, pay later -> set price -> attach real patient
      const emergency = await openEmergency(page)
      await addBillItem(emergency, 'Emergency Sutures')
      await saveEmergency(emergency)

      // Reopen Unknown patient emergency bill, Admin sets price, moves bill to Mary Enow
      await openQueueBill(page, 'Unknown patient', 'To pay')
      await expect(
        page
          .locator('[data-slot="ws-bill"]')
          .getByText('Emergency', { exact: true })
          .first(),
      ).toBeVisible()
      await page
        .getByRole('row', { name: /Emergency Sutures/ })
        .getByRole('button', { name: 'Item actions' })
        .click()
      await page.getByRole('menuitem', { name: 'Set price' }).click()
      await page.getByLabel(/Unit price/).fill('3500')
      await page.getByRole('button', { name: 'Save price' }).click()
      await expect(page.getByText('3,500').first()).toBeVisible()

      await linkBillToPatient(page, 'Mary Enow')
      await expect(
        page
          .locator('[data-slot="ws-bill"]')
          .getByText('Emergency', { exact: true })
          .first(),
      ).toBeVisible()

      // 9. Close shift OFFLINE (expected cash = 5000 - 1000 + 500 = 4500), then reconnect and verify server cash_closings
      await page.getByRole('link', { name: 'Close shift' }).click()
      await expect(
        page.getByRole('heading', { name: 'Close shift', level: 1 }),
      ).toBeVisible()
      await expect(page.getByText('4,500').first()).toBeVisible()

      await ctx.setOffline(true)
      await page.getByLabel('Actual cash counted').fill('4500')
      await expect(page.getByText('Cash matches')).toBeVisible()
      await closeShift(page, '4500')

      await ctx.setOffline(false)
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('cash_closings')
              .select('counted_cash, difference, expected_by_method')
              .eq('clinic_id', hosp.clinicId)
            return data?.[0] ?? null
          },
          { timeout: 20_000 },
        )
        .toMatchObject({
          counted_cash: 4500,
          difference: 0,
          expected_by_method: { cash: 4500 },
        })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
