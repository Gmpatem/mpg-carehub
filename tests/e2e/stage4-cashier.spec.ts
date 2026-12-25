import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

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

      // 3. New bill (F2) -> register patient -> Save and open bill
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: /Save and open bill/i }),
      ).toBeVisible()
      await page.getByLabel('Full name').fill('Mary Enow')
      await page.getByLabel(/Phone/i).fill('677112233')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByRole('textbox', { name: 'Age' }).fill('32')
      await page.getByRole('button', { name: /Save and open bill/i }).click()

      await expect(
        page.getByRole('heading', { name: 'Mary Enow' }),
      ).toBeVisible({
        timeout: 15_000,
      })

      // 4. Add Consultation service (draft) -> reload to simulate power cut -> reopen via Unfinished notice
      const itemSearch = page.getByPlaceholder(/Search services or drugs/i)
      await itemSearch.fill('General Consultation')
      await page.getByRole('option', { name: /General Consultation/i }).click()
      await expect(page.getByText('Unsaved', { exact: true })).toBeVisible()
      // Allow async IndexedDB draft write to settle before simulated power-cut reload
      await page.waitForTimeout(150)

      await page.reload()
      await expect(page.getByText('Grace Ndi')).toBeVisible({ timeout: 20_000 })
      await page.getByText('Grace Ndi').click()
      await typePin(page, '1234')

      await expect(
        page.getByRole('heading', { name: 'Mary Enow' }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText('General Consultation')).toBeVisible()
      await page.getByRole('link', { name: 'Cashier' }).click()
      await expect(
        page.getByText(/Unfinished bill for Mary Enow/i),
      ).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: 'Open bill' }).click()
      await expect(page.getByText('General Consultation')).toBeVisible()

      // 5. Take payment (F4) with cash 10,000 for 5,000 -> change due 5,000 -> Payment saved
      await page.keyboard.press('F4')
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Take payment' }),
      ).toBeVisible()
      await page.getByLabel('Cash given').fill('10000')
      await expect(page.getByText('Change due')).toBeVisible()
      await page.getByRole('button', { name: 'Save and print receipt' }).click()

      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await expect(page.getByText(/Receipt C1-00001/)).toBeVisible()

      // Close Payment saved -> back to Bill -> check Refund works on C1-00001
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await expect(page.getByText('Mary Enow')).toBeVisible()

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
      await page.getByText('Mary Enow').click()
      await page.getByRole('button', { name: 'Refund' }).click()
      await page.getByLabel('Refund amount').fill('1000')
      await page.getByLabel('Reason').fill('Discount adjustment')
      await page.getByRole('button', { name: 'Refund and print slip' }).click()
      await expect(page.locator('#root').getByText('C1-00002')).toBeVisible({
        timeout: 10_000,
      })

      // 7. Walk-in sale flow (only products)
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
      const walkInSearch = page.getByPlaceholder(/Search drugs or stock items/i)
      await walkInSearch.fill('General Consultation')
      await expect(
        page.getByRole('option', { name: /General Consultation/i }),
      ).toHaveCount(0)
      await walkInSearch.fill('Paracetamol')
      await page.getByRole('option', { name: /Paracetamol/i }).click()
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await page.keyboard.press('F4')
      await page.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible()
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      // Verify no stale unfinished walk-in notice remains after paying
      await expect(page.getByText(/Unfinished walk-in sale/i)).toHaveCount(0)

      // 8. Emergency flow -> open bill now -> add unpriced item -> set price -> attach real patient
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('button', { name: 'Emergency, open bill now' }),
      ).toBeVisible()
      await page
        .getByRole('button', { name: 'Emergency, open bill now' })
        .click()
      await expect(page.getByText('Unknown patient').first()).toBeVisible()
      await expect(
        page.getByText('Emergency', { exact: true }).first(),
      ).toBeVisible()
      const emSearch = page.getByPlaceholder(/Search services or drugs/i)
      await emSearch.fill('Emergency Sutures')
      await page.getByRole('option', { name: /Emergency Sutures/i }).click()
      await page.getByRole('button', { name: 'Pay later' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

      // Reopen Unknown patient emergency bill, Admin sets price, moves bill to Mary Enow
      await page.getByText('Unknown patient').click()
      await page.getByRole('button', { name: 'Set price' }).click()
      await page.getByLabel('Unit price').fill('3500')
      await page.getByRole('button', { name: 'Save price' }).click()
      await expect(page.getByText('3,500').first()).toBeVisible()

      await page.getByRole('button', { name: 'Add patient details' }).click()
      await page
        .getByPlaceholder(/Search by name, number, or phone/i)
        .fill('Mary Enow')
      await page.getByRole('button', { name: 'Move bill here' }).click()
      await expect(
        page.getByRole('heading', { name: 'Mary Enow' }),
      ).toBeVisible()
      await expect(
        page.getByText('Emergency', { exact: true }).first(),
      ).toBeVisible()

      // 9. Close the day OFFLINE (expected cash = 5000 - 1000 + 500 = 4500), then reconnect and verify server cash_closings
      await page.getByRole('link', { name: 'Close the day' }).click()
      await expect(
        page.getByRole('heading', { name: 'Close the day', level: 1 }),
      ).toBeVisible()
      await expect(page.getByText('4,500').first()).toBeVisible()

      await ctx.setOffline(true)
      await page.getByLabel('Cash counted').fill('4500')
      await expect(page.getByText('Exact match')).toBeVisible()
      await page
        .getByRole('button', { name: 'Close the day and print summary' })
        .click()
      await expect(page.getByText('The day is closed')).toBeVisible({
        timeout: 10_000,
      })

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
