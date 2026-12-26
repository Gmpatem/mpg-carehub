import { expect, test, type Page } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

async function addItemAndOpenTakePayment(page: Page, itemName: string) {
  const search = page.getByLabel(/Add service or drug/i)
  await search.click()
  await search.fill(itemName)
  await page
    .getByRole('option', { name: new RegExp(itemName, 'i') })
    .first()
    .click()
  await page.keyboard.press('F4')
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10_000 })
}

test.describe('Last Round Item 2: Mobile money payment requests (real Edge Function)', () => {
  test.use({ actionTimeout: 10_000 })
  test('2a-2k: unsaved bill save-then-ask, Test phone MTN/Orange, confirm, refuse, not enough money, stop waiting + paid later, paid after cash, cash+MTN+Orange, provider Refund only', async ({
    browser,
  }) => {
    test.setTimeout(60_000)

    const code = `lrmm-${Date.now().toString(36)}`
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code,
      name: 'Mobile Money Clinic',
      shortName: 'MMC',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'admin'],
          must_change_password: false,
        },
      ],
    })

    // Enable payment_request_methods on the sample clinic & add a service priced 6,000 XAF
    await admin
      .from('clinics')
      .update({ payment_request_methods: ['mtn_momo', 'orange_money'] })
      .eq('id', hosp.clinicId)
    const { error: svcErr } = await admin.from('services').insert({
      id: crypto.randomUUID(),
      clinic_id: hosp.clinicId,
      name: 'Consultation',
      category: 'consultation',
      price: 6000,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 2,
    })
    if (svcErr) throw svcErr
    await admin.from('clinics').update({ last_seq: 2 }).eq('id', hosp.clinicId)

    const ctx1 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctx2 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const cashierPage = await ctx1.newPage()
    const phonePage = await ctx2.newPage()

    try {
      await completeBrowserOnboarding(cashierPage, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
        computerName: 'Cashier 1',
      })
      await completeBrowserOnboarding(phonePage, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
        computerName: 'Test Phone',
      })

      await phonePage.goto(`/h/${code}/test-phone`)
      await phonePage.getByRole('button', { name: /Grace Ndi/i }).click()
      await typePin(phonePage, '1357')
      await expect(
        phonePage.getByText(/TEST\. No real money moves/i),
      ).toBeVisible({ timeout: 15_000 })

      // 1b: Cashier search with no match shows its message once
      const cashierSearch = cashierPage.getByRole('combobox').first()
      await cashierSearch.fill('zzzznomatch')
      await expect(
        cashierPage.getByText(/No patients or receipts match/i),
      ).toHaveCount(1, { timeout: 10_000 })
      await cashierSearch.fill('')

      // --- Flow 1: Unsaved bill -> Cash 2,000 + MTN MoMo 2,000 + Orange Money 2,000 ---
      await cashierPage
        .getByRole('button', { name: 'New bill', exact: true })
        .click()
      await cashierPage.getByLabel(/Full name/i).fill('Aline Fon')
      await cashierPage.getByRole('radio', { name: 'Female' }).click()
      await cashierPage.getByRole('textbox', { name: 'Age' }).fill('30')
      await cashierPage
        .getByRole('button', { name: /Save and open bill/i })
        .click()
      await expect(
        cashierPage.getByRole('heading', { name: 'Aline Fon' }),
      ).toBeVisible({ timeout: 15_000 })

      // Cash 2,000
      await addItemAndOpenTakePayment(cashierPage, 'Consultation')
      await cashierPage.getByLabel('Amount').fill('2000')
      await cashierPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashierPage.getByText(/Payment saved/i)).toBeVisible({
        timeout: 10_000,
      })
      await cashierPage.getByRole('button', { name: /Take the rest/i }).click()

      // MTN MoMo 2,000 request
      await cashierPage.getByLabel('Amount').fill('2000')
      await cashierPage.getByRole('radio', { name: 'MTN MoMo' }).click()
      await cashierPage.getByLabel(/Phone that pays/i).fill('670000111')
      await cashierPage.getByRole('button', { name: /Send request/i }).click()
      await expect(
        cashierPage.getByText(/Waiting for the phone, 2,000 XAF/i).first(),
      ).toBeVisible({ timeout: 15_000 })

      // PR #11 #2: Press "Check again" while the request is waiting -> no error, still waiting
      await cashierPage.getByRole('button', { name: /Check again/i }).click()
      await expect(
        cashierPage.getByText(/Waiting for the phone, 2,000 XAF/i).first(),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        cashierPage.getByText(/Could not check|error|crash|failed/i),
      ).toHaveCount(0)

      // 1a: Wait 5 seconds after the request (past polling check) -> masked phone must still be shown, never undefined or full number
      await cashierPage.waitForTimeout(5_000)
      await cashierPage.getByRole('button', { name: /Check again/i }).click()
      await expect(
        cashierPage.getByText(/MTN MoMo · 6 70 \.\. \.\. 11/i),
      ).toBeVisible({
        timeout: 10_000,
      })
      await expect(cashierPage.getByText(/undefined/i)).toHaveCount(0)
      await expect(cashierPage.getByText('670000111')).toHaveCount(0)

      // Test phone must display "MTN MoMo" (never raw "mtn_momo")
      await expect(phonePage.getByText('MTN MoMo')).toBeVisible({
        timeout: 10_000,
      })
      await expect(phonePage.getByText('mtn_momo')).toHaveCount(0)
      await phonePage.getByRole('button', { name: 'Confirm' }).click()

      // Cashier page sees Payment saved dialog automatically with M-00001!
      await expect(cashierPage.getByText(/Receipt M-00001/i)).toBeVisible({
        timeout: 15_000,
      })
      // PR #11 #8: Waiting toast must go away when the answer arrives
      await expect(
        cashierPage.getByText(/Waiting for the phone, 2,000 XAF/i),
      ).toHaveCount(0)
      await cashierPage.keyboard.press('Escape')
      await expect(
        cashierPage.getByText(/Paid, 2,000 XAF \(MTN MoMo\)/i),
      ).toBeVisible({ timeout: 10_000 })

      // Provider-confirmed payment must show Refund and NOT Correct, plus manual-refund note
      const momoRow = cashierPage.getByRole('row', { name: /MTN MoMo/i })
      await expect(
        momoRow.getByText('Confirmed by the provider', { exact: true }),
      ).toBeVisible()
      await expect(
        momoRow.getByText(/Give the money back by hand/i),
      ).toBeVisible()
      await expect(
        momoRow.getByRole('button', { name: 'Refund' }),
      ).toBeVisible()
      await expect(
        momoRow.getByRole('button', { name: 'Correct' }),
      ).toHaveCount(0)

      // Orange Money 2,000: Refuse first -> Try again -> Confirm
      if (await cashierPage.getByRole('dialog').isVisible()) {
        await cashierPage
          .getByRole('button', { name: /Take the rest/i })
          .click()
      } else {
        await cashierPage.keyboard.press('F4')
      }
      await cashierPage.getByRole('radio', { name: 'Orange Money' }).click()
      await cashierPage.getByLabel(/Phone that pays/i).fill('690000222')
      await cashierPage.getByRole('button', { name: /Send request/i }).click()
      await expect(phonePage.getByText('Orange Money')).toBeVisible({
        timeout: 10_000,
      })
      await expect(phonePage.getByText('orange_money')).toHaveCount(0)
      await phonePage.getByRole('button', { name: 'Refuse' }).click()
      await expect(
        cashierPage.getByText(/Refused by the phone holder/i),
      ).toBeVisible({ timeout: 15_000 })

      // Try again -> Not enough money
      await cashierPage.getByRole('button', { name: /Try again/i }).click()
      await cashierPage.getByRole('radio', { name: 'Orange Money' }).click()
      await cashierPage.getByLabel(/Phone that pays/i).fill('690000222')
      await cashierPage.getByRole('button', { name: /Send request/i }).click()
      await expect(phonePage.getByText('Orange Money')).toBeVisible({
        timeout: 10_000,
      })
      await phonePage.getByRole('button', { name: 'Not enough money' }).click()
      await expect(
        cashierPage.getByText(/Not enough money on the phone/i),
      ).toBeVisible({ timeout: 15_000 })

      // Try again -> Stop waiting -> patient confirms later -> payment still saved once
      await cashierPage.getByRole('button', { name: /Try again/i }).click()
      await cashierPage.getByRole('radio', { name: 'Orange Money' }).click()
      await cashierPage.getByLabel(/Phone that pays/i).fill('690000222')
      await cashierPage.getByRole('button', { name: /Send request/i }).click()
      await expect(
        cashierPage.getByRole('button', { name: /Stop waiting/i }),
      ).toBeVisible({ timeout: 15_000 })
      await cashierPage.getByRole('button', { name: /Stop waiting/i }).click()
      await expect(
        cashierPage.getByText(/Stopped waiting on this screen/i),
      ).toBeVisible()

      await expect(phonePage.getByText('Orange Money')).toBeVisible({
        timeout: 10_000,
      })
      await phonePage.getByRole('button', { name: 'Confirm' }).click()

      await expect(
        cashierPage.getByText(/Paid, 2,000 XAF \(Orange Money\)/i),
      ).toBeVisible({ timeout: 15_000 })
      if (await cashierPage.getByRole('dialog').isVisible()) {
        await cashierPage.keyboard.press('Escape')
      }

      // Verify exact server payments: 1 cash + 1 mtn_momo + 1 orange_money = 6,000
      const { data: payments } = await admin
        .from('payments')
        .select('method, amount, provider')
        .eq('clinic_id', hosp.clinicId)
        .order('created_at', { ascending: true })
      expect(payments).toHaveLength(3)
      expect(payments?.reduce((s, p) => s + p.amount, 0)).toBe(6000)
      expect(payments?.map((p) => p.method)).toEqual([
        'cash',
        'mtn_momo',
        'orange_money',
      ])

      // --- Flow 2: Paid after cash -> overpaid issue with truthful message ---
      await cashierPage.getByRole('link', { name: 'Cashier' }).click()
      await cashierPage
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await cashierPage.getByLabel(/Full name/i).fill('Jean Paul')
      await cashierPage
        .getByRole('radio', { name: 'Male', exact: true })
        .click()
      await cashierPage.getByRole('textbox', { name: 'Age' }).fill('35')
      await cashierPage
        .getByRole('button', { name: /Save and open bill/i })
        .click()
      await addItemAndOpenTakePayment(cashierPage, 'Consultation')
      await cashierPage.getByRole('radio', { name: 'MTN MoMo' }).click()
      await cashierPage.getByLabel(/Phone that pays/i).fill('670000999')
      await cashierPage.getByRole('button', { name: /Send request/i }).click()
      await expect(
        cashierPage.getByText(/Waiting for the phone, 6,000 XAF/i).first(),
      ).toBeVisible({ timeout: 15_000 })

      // Cashier takes cash 6,000 while request waits
      await cashierPage.keyboard.press('F4')
      await cashierPage.getByRole('radio', { name: 'Cash' }).click()
      await expect(
        cashierPage.getByText(/still waits\. If it is paid too/i),
      ).toBeVisible()
      await cashierPage
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(cashierPage.getByText(/Payment saved/i)).toBeVisible({
        timeout: 10_000,
      })
      await cashierPage.keyboard.press('Escape')

      // Phone confirms afterwards -> saved once + truthful overpaid issue
      await expect(phonePage.getByText('MTN MoMo')).toBeVisible({
        timeout: 10_000,
      })
      await phonePage.getByRole('button', { name: 'Confirm' }).click()

      await expect
        .poll(async () => {
          const { data } = await admin
            .from('issues')
            .select('kind, details')
            .eq('clinic_id', hosp.clinicId)
            .eq('kind', 'overpaid')
          return data ?? []
        })
        .toHaveLength(1)

      await expect(cashierPage.getByRole('dialog')).toBeVisible({
        timeout: 10_000,
      })
      await cashierPage.keyboard.press('Escape')
      await cashierPage.getByRole('link', { name: 'Reports' }).click()
      await cashierPage.getByRole('radio', { name: /Issues/i }).click()
      await expect(
        cashierPage.getByText(
          /mobile money payment arrived after the bill was already paid/i,
        ),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        cashierPage.getByText(/Two computers took payments for the same bill/i),
      ).toHaveCount(0)
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })
})
