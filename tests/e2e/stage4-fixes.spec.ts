import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'
import {
  addBillItem,
  configureReceiptPrinter,
  closeShift,
  goToPayment,
  newBillForNewPatient,
  openEmergency,
  openNewBill,
  openPaymentAction,
  openQueueBill,
  saveEmergency,
  startWalkInSale,
  takeCash,
  takePartialCash,
} from './helpers/cashierUi.js'

async function installPaperCapture(page: Page) {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __printedPapers?: string[]
    }
    win.__printedPapers = []
    window.print = () => {
      const el = document.querySelector('[data-testid="paper-receipt"]')
      win.__printedPapers?.push(el?.textContent ?? '')
      window.setTimeout(() => {
        window.dispatchEvent(new Event('afterprint'))
      }, 40)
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

test.describe('Stage 4 PR #5 Review Fixes', () => {
  test('Points 1 & 2: accurate paper receipt under 4x CPU, 20-Papers format, closing paper, and Take payment validation/remote balance', async ({
    browser,
  }) => {
    test.setTimeout(90_000)

    const code = `s4f12-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'PR5 Receipt Clinic',
      shortName: 'PR5 Receipt',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const svcId = randomUUID()
    await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'Special Lab 2025',
      category: 'lab',
      price: 2025,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('clinics').update({ last_seq: 10 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    await installPaperCapture(page)

    try {
      await loginAndSetup(
        page,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )

      await configureReceiptPrinter(page, code)

      // Engage 4x CPU throttling for Point 1 race check on the very first payment
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

      const popup = await newBillForNewPatient(page, {
        name: 'Receipt Check Patient',
        age: '31',
      })
      await addBillItem(popup, 'Special Lab 2025')

      // First payment: 1,000 on 2,025 bill
      await goToPayment(page)
      const pay = page.locator('[data-slot="ws-pay"]')
      await expect(pay.getByText('The balance is now')).toHaveCount(0)
      await takePartialCash(page, '1000')

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __printedPapers?: string[] })
                .__printedPapers?.length ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(1)
      const paper1 = await page.evaluate(
        () =>
          (window as unknown as { __printedPapers?: string[] })
            .__printedPapers?.[0] ?? '',
      )
      expect(paper1).toContain('P-0001')
      expect(paper1).toContain('Special Lab 2025')
      expect(paper1).toContain('2,025')
      expect(paper1).toContain('Paid before')
      expect(paper1).toContain('Paid now, Cash')
      expect(paper1).toContain('Total paid')
      expect(paper1).toContain('1,025')

      // Print again -> short copy format (no item table)
      await openPaymentAction(page, 'Print')
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __printedPapers?: string[] })
                .__printedPapers?.length ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(2)
      const copyPaper = await page.evaluate(
        () =>
          (window as unknown as { __printedPapers?: string[] })
            .__printedPapers?.[1] ?? '',
      )
      expect(copyPaper).toContain('COPY')
      expect(copyPaper).toContain('Paid now, Cash')
      expect(copyPaper).toContain('Total paid')
      expect(copyPaper).not.toContain('Special Lab 2025')

      await page.getByRole('button', { name: 'Take the rest' }).click()
      const payBtn = pay.getByRole('button', { name: /Take payment & print/ })
      await expect(payBtn).toBeVisible()

      // Point 2: Validation errors on balance 1,025
      await page.keyboard.press('F4')
      await pay.getByRole('button', { name: 'Partial payment' }).click()
      const amt2 = pay.getByLabel('Amount to pay now')
      await amt2.fill('90000')
      await pay.getByLabel('Cash received').fill('90000')
      await expect(
        pay.getByText('The balance is 1,025 XAF. Enter that or less.'),
      ).toBeVisible()
      await expect(payBtn).toBeDisabled()

      await amt2.click()
      await amt2.fill('1025')
      await pay.getByLabel('Cash received').click()
      await pay.getByLabel('Cash received').fill('500')
      await expect(pay.getByText('Still short')).toBeVisible()
      await expect(pay.getByText(/\b525\b/).first()).toBeVisible()
      await expect(payBtn).toBeDisabled()

      // Nothing is saved by accident: without cash received the button waits
      await pay.getByLabel('Cash received').fill('')
      await expect(payBtn).toBeDisabled()

      // The exact amount -> second payment 1,025 completes bill
      await takeCash(page, '1025')

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __printedPapers?: string[] })
                .__printedPapers?.length ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(3)
      const paper2 = await page.evaluate(
        () =>
          (window as unknown as { __printedPapers?: string[] })
            .__printedPapers?.[2] ?? '',
      )
      expect(paper2).toContain('Paid before')
      expect(paper2).toContain('1,000')
      expect(paper2).toContain('Paid now, Cash')
      expect(paper2).toContain('1,025')
      expect(paper2).toContain('2,025')
      expect(paper2).toContain('0 XAF')

      // Refund slip format check
      await openQueueBill(page, 'Receipt Check Patient')
      const history = page.getByRole('button', { name: /Payment history/ })
      if ((await history.getAttribute('aria-expanded')) !== 'true')
        await history.click()
      const firstPayment = page
        .locator('div')
        .filter({ has: page.getByText('C1-00001', { exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'Refund' }) })
        .last()
      await firstPayment.getByRole('button', { name: 'Refund' }).click()
      await page.getByLabel('Amount to refund').fill('500')
      await page.getByLabel('Reason').fill('Test refund slip')
      await page.getByRole('button', { name: 'Confirm refund' }).click()
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __printedPapers?: string[] })
                .__printedPapers?.length ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(4)
      const refundPaper = await page.evaluate(
        () =>
          (window as unknown as { __printedPapers?: string[] })
            .__printedPapers?.[3] ?? '',
      )
      expect(refundPaper).toContain('Given back, Cash')
      expect(refundPaper).toContain('C1-00001')
      expect(refundPaper).toContain('Test refund slip')

      // Closing summary paper must NOT contain Visit/Bill or Patient lines, and button must not clip at 1366x768
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      await page.getByRole('link', { name: 'Close shift' }).click()
      const closeBtn = page.getByRole('button', { name: /^Close shift &/ })
      await expect(closeBtn).toBeVisible()
      const clipCheck = await closeBtn.evaluate((el) => ({
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
      }))
      expect(clipCheck.scrollW).toBeLessThanOrEqual(clipCheck.clientW + 1)

      await closeShift(page, '1525')
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __printedPapers?: string[] })
                .__printedPapers?.length ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(5)
      const closingPaper = await page.evaluate(() => {
        const arr =
          (window as unknown as { __printedPapers?: string[] })
            .__printedPapers ?? []
        return arr[arr.length - 1] ?? ''
      })
      expect(closingPaper).not.toContain('Patient')
      expect(closingPaper).not.toContain('BillV-')
      expect(closingPaper).toContain('Closed')
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Point 2 remote balance update, Point 3 returning patient old bill, Point 4 no empty visit + buyer name + no Paid on empty bill', async ({
    browser,
  }) => {
    test.setTimeout(60_000)

    const code = `s4f34-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'PR5 Visits Clinic',
      shortName: 'PR5 Visits',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'cashier2',
          full_name: 'Daniel Ewumbue',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const svcId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()
    const oldPtId = randomUUID()
    const oldVisitId = randomUUID()

    await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'Consult PR5',
      category: 'consultation',
      price: 6250,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Zinc Syrup',
      strength: '20 mg',
      form: 'Bottle',
      category: 'Supplement',
      smallest_unit_name: 'bottle',
      low_stock_level: 5,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 11,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'bottle',
      size: 1,
      selling_price: 1500,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 12,
    })
    await admin.from('patients').insert({
      id: oldPtId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-1103',
      full_name: 'Martha Returning',
      phone: '677331103',
      sex: 'female',
      created_by: hosp.staff[0].staffId,
      seq: 13,
    })
    // Unpaid outpatient visit from 3 November (no discharged_at!)
    await admin.from('visits').insert({
      id: oldVisitId,
      clinic_id: hosp.clinicId,
      patient_id: oldPtId,
      visit_number: 'V-11003',
      opened_at: '2026-11-03T09:00:00.000Z',
      is_walk_in: false,
      is_emergency: false,
      created_by: hosp.staff[0].staffId,
      seq: 14,
    })
    await admin.from('bill_items').insert({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      visit_id: oldVisitId,
      kind: 'service',
      service_id: svcId,
      name: 'Consult PR5',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 6250,
      amount: 6250,
      created_by: hosp.staff[0].staffId,
      seq: 15,
    })
    await admin.from('clinics').update({ last_seq: 15 }).eq('id', hosp.clinicId)

    const ctx1 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctx2 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const p1 = await ctx1.newPage()
    const p2 = await ctx2.newPage()
    await installPaperCapture(p1)
    await installPaperCapture(p2)

    try {
      await loginAndSetup(
        p1,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )
      await loginAndSetup(
        p2,
        code,
        hosp.staff[1].username,
        hosp.staff[1].password,
      )

      // Point 4: Walk-in sale opened and left empty saves NO visit
      await startWalkInSale(p1)
      await p1.keyboard.press('Escape')
      await expect(p1.getByRole('dialog')).toBeHidden()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      const { count: walkInCount } = await admin
        .from('visits')
        .select('id', { count: 'exact', head: true })
        .eq('clinic_id', hosp.clinicId)
      expect(walkInCount).toBe(1) // only V-11003

      // Point 3: Returning patient with Nov 3 bill -> "Yes, open this record" opens a NEW bill, shows Older debt + "Open that bill"
      const popup1 = await openNewBill(p1)
      await popup1.getByRole('tab', { name: 'New patient' }).click()
      await popup1.getByLabel('Full name').fill('Martha Returning')
      await popup1
        .getByRole('button', { name: 'Yes, use this patient' })
        .click()
      await expect(
        popup1.getByRole('button', { name: 'Change patient' }),
      ).toBeVisible()
      // Must NOT have opened V-11003!
      await expect(popup1.getByText('V-11003')).toHaveCount(0)
      await expect(popup1.getByText(/Older balance: 6,250/i)).toBeVisible()
      await addBillItem(popup1, 'Consult PR5')
      await goToPayment(p1)
      await expect(p1.getByText(/Older debt/i)).toBeVisible()
      await expect(p1.getByRole('button', { name: 'View debt' })).toBeVisible()
      // Not kept: the new bill is only a draft of this computer

      // Point 4: Walk-in sale with buyer name "Mme Ngo" saves buyer_name in the same visit.open op, amount locked
      const walkIn = await startWalkInSale(p1)
      await walkIn.getByLabel(/Buyer name/i).fill('Mme Ngo')
      await addBillItem(walkIn, 'Zinc Syrup')
      await p1.getByRole('button', { name: 'Add anyway' }).click()
      await goToPayment(p1)
      const pay1 = p1.locator('[data-slot="ws-pay"]')
      // A walk-in pays in full: there is no other amount and no "later"
      await expect(
        pay1.getByRole('button', { name: 'Partial payment' }),
      ).toHaveCount(0)
      await expect(pay1.getByRole('button', { name: 'Pay later' })).toHaveCount(
        0,
      )
      await takeCash(p1, '1500')

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('visits')
              .select('buyer_name')
              .eq('clinic_id', hosp.clinicId)
              .eq('is_walk_in', true)
            return data?.[0]?.buyer_name ?? null
          },
          { timeout: 15_000 },
        )
        .toBe('Mme Ngo')

      // Point 2: Remote payment while Take payment dialog is open shows "The balance is now ..." + "Use new balance"
      const openOldBill = async (p: Page) => {
        await p.getByPlaceholder('Name, bill or receipt').fill('V-11003')
        await p
          .locator('[data-slot="ws-queue"]')
          .getByRole('button')
          .filter({ hasText: 'Martha Returning' })
          .first()
          .click()
        await expect(p.getByText('Bill V-11003')).toBeVisible()
        await p.keyboard.press('F4')
        await p
          .locator('[data-slot="ws-pay"]')
          .getByRole('button', { name: 'Partial payment' })
          .click()
      }
      await openOldBill(p1)
      const amt1 = pay1.getByLabel('Amount to pay now')
      await expect(amt1).toHaveValue(/^6,?250$/)
      // The cashier types the amount
      await amt1.fill('6200')

      // Second computer pays 3,000 on V-11003 while p1 dialog is open
      await openOldBill(p2)
      const p2Amt = p2.getByLabel('Amount to pay now')
      await p2Amt.click()
      await p2Amt.fill('3000')
      await takeCash(p2, '3000')

      await expect(pay1.getByText('The balance is now 3,250 XAF')).toBeVisible({
        timeout: 20_000,
      })
      // Typed amount MUST stay 6,200 until "Use new balance" is clicked
      await expect(amt1).toHaveValue(/^6,?200$/)
      await pay1.getByRole('button', { name: 'Use new balance' }).click()
      await expect(amt1).toHaveValue(/^3,?250$/)

      // Point 4: Emergency bill with 0 items never shows "Paid"
      await saveEmergency(await openEmergency(p1))
      await p1.getByRole('link', { name: 'Cashier' }).click()
      await p1.getByLabel('Name, bill or receipt').fill('')
      await p1.getByRole('tab', { name: /Recent/ }).click()
      const unknownRow = p1
        .locator('[data-slot="ws-queue"]')
        .getByRole('button')
        .filter({ hasText: 'Unknown patient' })
      await expect(unknownRow).toContainText('No items')
      await expect(unknownRow).not.toContainText('Paid')
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('Points 6, 7 & 8: refund method counts on Close the day, correction nets cleanly, and two windows share draft without doubling', async ({
    browser,
  }) => {
    test.setTimeout(90_000)

    const code = `s4f678-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'PR5 Methods Clinic',
      shortName: 'PR5 Methods',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const svc5k = randomUUID()
    const svc2k = randomUUID()
    await admin.from('services').insert([
      {
        id: svc5k,
        clinic_id: hosp.clinicId,
        name: 'Lab 5k',
        category: 'lab',
        price: 5000,
        active: true,
        created_by: hosp.staff[0].staffId,
        seq: 10,
      },
      {
        id: svc2k,
        clinic_id: hosp.clinicId,
        name: 'Consult 2k',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: hosp.staff[0].staffId,
        seq: 11,
      },
    ])
    await admin.from('clinics').update({ last_seq: 11 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const w1 = await ctx.newPage()
    await installPaperCapture(w1)

    try {
      await loginAndSetup(
        w1,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )

      // Point 6: Pay 5,000 by MTN MoMo, refund 1,000 in Cash
      const momoPopup = await newBillForNewPatient(w1, {
        name: 'Momo Refund Patient',
        age: '40',
      })
      await addBillItem(momoPopup, 'Lab 5k')
      await goToPayment(w1)
      const pay = w1.locator('[data-slot="ws-pay"]')
      await pay.getByRole('radio', { name: 'MTN MoMo' }).click()
      await pay.getByLabel('Transaction reference').fill('MM-5000-1')
      await pay.getByRole('button', { name: /Record verified payment/ }).click()
      await expect(w1.getByText('Payment saved')).toBeVisible()

      await openQueueBill(w1, 'Momo Refund Patient')
      await openPaymentAction(w1, 'Refund')
      const refDlg = w1.getByRole('dialog')
      await expect(
        refDlg.getByRole('radio', { name: 'MTN MoMo' }),
      ).toHaveAttribute('aria-checked', 'true')
      await refDlg.getByRole('radio', { name: 'Cash' }).click()
      const refAmtInput = refDlg.getByLabel('Amount to refund')
      await refAmtInput.click()
      await refAmtInput.fill('1000')
      await refDlg.getByLabel('Reason').fill('Cash refund')
      await refDlg.getByRole('button', { name: 'Confirm refund' }).click()
      await expect(w1.locator('#root').getByText('C1-00002')).toBeVisible()

      // Point 7: Pay 5,000 Cash on another bill and correct to 500 Cash -> Received 500, Refunds 0, Expected 500
      const corrPopup = await newBillForNewPatient(w1, {
        name: 'Correction Net Patient',
        sex: 'Male',
        age: '33',
      })
      await addBillItem(corrPopup, 'Lab 5k')
      await goToPayment(w1)
      await takeCash(w1, '5000')

      await openQueueBill(w1, 'Correction Net Patient')
      await openPaymentAction(w1, 'Correct')
      const corrDlg = w1.getByRole('dialog')
      await corrDlg.getByLabel('Correct amount').fill('500')
      await corrDlg.getByLabel('Reason').fill('One zero too many')
      await corrDlg.getByRole('button', { name: /Save correction/i }).click()
      await expect(
        w1.locator('#root').getByText('500 XAF', { exact: true }).first(),
      ).toBeVisible()

      // Check Close the day: Cash = received -500? Wait: 500 (from correction) + 0 (from refund) = received 500, refunds 1000, expected -500! MTN MoMo = 5000 / 0 / 5000
      await w1.getByRole('link', { name: 'Close shift' }).click()
      const cashRow = w1.getByRole('row', { name: /^Cash \d/ })
      const momoRow = w1.getByRole('row', { name: /MTN MoMo/i })
      await expect(cashRow).toContainText('500')
      await expect(cashRow).toContainText('1,000')
      await expect(cashRow).toContainText('−500')
      await expect(momoRow).toContainText('5,000')
      await expect(momoRow).toContainText('0')

      await closeShift(w1, '0')

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('cash_closings')
              .select('expected_by_method')
              .eq('clinic_id', hosp.clinicId)
            return data?.[0]?.expected_by_method ?? null
          },
          { timeout: 20_000 },
        )
        .toEqual({ cash: -500, mtn_momo: 5000 })

      // Point 8: Two windows on the same draft -> Pay later in window 1 updates window 2 (7,000, not 9,000)
      await w1
        .getByRole('dialog')
        .getByRole('button', { name: 'Back to Cashier' })
        .click()
      const draftPopup = await newBillForNewPatient(w1, {
        name: 'Shared Draft Patient',
        age: '26',
      })
      await addBillItem(draftPopup, 'Lab 5k')
      await goToPayment(w1)
      await expect(w1).toHaveURL(/cashier\/bill\//)
      await addBillItem(w1, 'Consult 2k')
      await expect(w1.getByText('Unsaved', { exact: true })).toBeVisible()
      await w1.waitForTimeout(200)
      const sharedBillUrl = w1.url()

      const w2 = await ctx.newPage()
      await installPaperCapture(w2)
      await w2.goto(sharedBillUrl)
      await w2.getByRole('button', { name: /Grace Ndi/i }).click()
      await typePin(w2, '1234')
      await expect(
        w2.getByRole('heading', { name: 'Shared Draft Patient' }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(w2.getByText('Unsaved', { exact: true })).toBeVisible()

      await w1.getByRole('button', { name: 'Pay later' }).click()
      await expect(w1.getByRole('heading', { name: 'Cashier' })).toBeVisible()

      // Window 2 must drop Unsaved copy and keep total at 7,000 (NOT 9,000)
      await expect(w2.getByText('Unsaved', { exact: true })).toHaveCount(0, {
        timeout: 10_000,
      })
      await expect(w2.getByText('7,000 XAF').first()).toBeVisible()
      await expect(w2.getByText('9,000 XAF')).toHaveCount(0)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('PR5-followup Points 1, 2 & 3: 10 correction receipts match screen, Correct caps amount (incl. credit), and real key presses replace amount on focus', async ({
    browser,
  }) => {
    test.setTimeout(120_000)

    const code = `s4f2-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'PR5 Followup Clinic',
      shortName: 'PR5 Followup',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })

    try {
      const { error: svcErr } = await admin.from('services').insert([
        {
          id: randomUUID(),
          clinic_id: hosp.clinicId,
          name: 'Checkup 5000',
          category: 'consultation',
          price: 5000,
          active: true,
          created_by: hosp.staff[0].staffId,
          seq: 1,
        },
        {
          id: randomUUID(),
          clinic_id: hosp.clinicId,
          name: 'Checkup 6500',
          category: 'consultation',
          price: 6500,
          active: true,
          created_by: hosp.staff[0].staffId,
          seq: 2,
        },
      ])
      if (svcErr) throw svcErr
      await admin
        .from('clinics')
        .update({ last_seq: 2 })
        .eq('id', hosp.clinicId)

      const page = await ctx.newPage()
      await installPaperCapture(page)
      await loginAndSetup(
        page,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
      )

      await configureReceiptPrinter(page, code)

      // Helper to open a new patient bill with one service
      const openNewBillWithService = async (
        patientName: string,
        serviceName: string,
      ) => {
        const popup = await newBillForNewPatient(page, {
          name: patientName,
          age: '28',
        })
        await addBillItem(popup, serviceName)
        await expect(
          popup.locator('table tbody tr').filter({ hasText: serviceName }),
        ).toBeVisible()
        await goToPayment(page)
        await expect(
          page.getByRole('heading', { name: patientName }),
        ).toBeVisible()
      }
      /** Another amount than the whole bill; the field opens focused. */
      const openAmount = async () => {
        await page.getByRole('button', { name: 'Partial payment' }).click()
        const field = page.getByLabel('Amount to pay now')
        await expect(field).toBeFocused()
        return field
      }

      // --- Point 3: real key presses in Take payment (F4 + Tab back + second click) & Refund ---
      await openNewBillWithService('Typing Test Patient', 'Checkup 5000')
      const amtInput = await openAmount()
      await page.keyboard.type('3000')
      await expect(amtInput).toHaveValue('3000')

      // Tab away and Tab back -> typing replaces value
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(amtInput).toBeFocused()
      await page.keyboard.type('2000')
      await expect(amtInput).toHaveValue('2000')

      // Second click places cursor normally (does not select-all again)
      await amtInput.click()
      await amtInput.evaluate((el: HTMLInputElement) => {
        el.setSelectionRange(1, 1)
      })
      await page.keyboard.type('5')
      await expect(amtInput).toHaveValue('25000')

      // Save payment of 3,000 via real click + typing
      await amtInput.blur()
      await amtInput.click()
      await page.keyboard.type('3000')
      await expect(amtInput).toHaveValue('3000')
      await takeCash(page, '3000')

      // Refund amount: click replaces prefilled amount via real key presses
      await openPaymentAction(page, 'Refund')
      const refundDialog = page.getByRole('dialog')
      const refundInput = refundDialog.getByLabel('Amount to refund')
      await expect(refundInput).toBeFocused()
      await page.keyboard.type('500')
      await expect(refundInput).toHaveValue('500')
      await refundDialog.getByRole('button', { name: 'Cancel' }).click()

      // --- Point 1: Correct 10 payments in a row (5,000 bill, 3,000 paid -> 500) & verify paper each time ---
      await page.evaluate(() => {
        ;(window as unknown as { __printedPapers: string[] }).__printedPapers =
          []
      })
      for (let i = 1; i <= 10; i += 1) {
        const name = `Corr Patient ${i}`
        await openNewBillWithService(name, 'Checkup 5000')
        await openAmount()
        await page.keyboard.type('3000')
        await takeCash(page, '3000')

        await openPaymentAction(page, 'Correct')
        const cd = page.getByRole('dialog')
        await expect(cd.getByLabel('Correct amount')).toBeFocused()
        await page.keyboard.type('500')
        await cd.getByLabel('Reason').fill(`Fix #${i}`)

        const beforeCount = await page.evaluate(
          () =>
            (window as unknown as { __printedPapers: string[] }).__printedPapers
              .length,
        )
        await cd.getByRole('button', { name: 'Save correction' }).click()
        await expect
          .poll(async () =>
            page.evaluate(
              () =>
                (window as unknown as { __printedPapers: string[] })
                  .__printedPapers.length,
            ),
          )
          .toBeGreaterThan(beforeCount)

        await expect
          .poll(() =>
            page.evaluate(() => {
              const papers = (
                window as unknown as { __printedPapers: string[] }
              ).__printedPapers
              return papers[papers.length - 1] ?? ''
            }),
          )
          .toMatch(/Paid now, Cash[\s\S]*500 XAF/)

        const corrPaper = await page.evaluate(() => {
          const papers = (window as unknown as { __printedPapers: string[] })
            .__printedPapers
          return papers[papers.length - 1] ?? ''
        })
        expect(corrPaper).toMatch(/Paid before[\s\S]*0 XAF/)
        expect(corrPaper).toMatch(/Paid now, Cash[\s\S]*500 XAF/)
        expect(corrPaper).toMatch(/Total paid[\s\S]*500 XAF/)
        expect(corrPaper).toMatch(/Balance[\s\S]*4,500 XAF/)

        if (i === 10) {
          // Verify later Print copy also matches
          const copyBefore = await page.evaluate(
            () =>
              (window as unknown as { __printedPapers: string[] })
                .__printedPapers.length,
          )
          await page
            .locator('div')
            .filter({ hasText: 'Correction of' })
            .filter({
              has: page.getByRole('button', { name: 'Print', exact: true }),
            })
            .last()
            .getByRole('button', { name: 'Print', exact: true })
            .click()
          await expect
            .poll(async () =>
              page.evaluate(
                () =>
                  (window as unknown as { __printedPapers: string[] })
                    .__printedPapers.length,
              ),
            )
            .toBeGreaterThan(copyBefore)
          const copyPaper = await page.evaluate(() => {
            const papers = (window as unknown as { __printedPapers: string[] })
              .__printedPapers
            return papers[papers.length - 1] ?? ''
          })
          expect(copyPaper).toContain('COPY')
          expect(copyPaper).toMatch(/Balance[\s\S]*4,500 XAF/)
        }
      }

      // --- Point 2: Correct caps amount at old + balance (and old amount when bill has credit) ---
      await openNewBillWithService('Cap Test Patient', 'Checkup 6500')
      await openAmount()
      await page.keyboard.type('3000')
      await takeCash(page, '3000')

      await openPaymentAction(page, 'Correct')
      const cdCap = page.getByRole('dialog')
      await expect(cdCap.getByLabel('Correct amount')).toBeFocused()
      await page.keyboard.type('90000')
      await cdCap.getByLabel('Reason').fill('Too large')
      await cdCap.getByRole('button', { name: 'Save correction' }).click()
      await expect(
        cdCap.getByText(
          'The highest amount allowed is 6,500 XAF. Enter that or less.',
        ),
      ).toBeVisible()
      await expect(cdCap).toBeVisible()
      await cdCap.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByText('To give back')).toHaveCount(0)

      // Credit bill: insert an extra payment directly on the server so balance < 0 (-1,000)
      await expect
        .poll(
          async () =>
            (
              await admin
                .from('visits')
                .select('id')
                .eq('clinic_id', hosp.clinicId)
            ).data?.length ?? 0,
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(12)
      const capUrlMatch = page.url().match(/\/cashier\/bill\/([0-9a-f-]+)/i)
      const capVisitId = capUrlMatch?.[1]
      expect(capVisitId).toBeTruthy()
      const { data: srvClinic } = await admin
        .from('clinics')
        .select('last_seq')
        .eq('id', hosp.clinicId)
        .single()
      const nextSeq = Number(srvClinic?.last_seq ?? 0) + 1
      await admin.from('payments').insert({
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        visit_id: capVisitId,
        receipt_number: `C9-00001`,
        kind: 'payment',
        method: 'cash',
        amount: 4500,
        taken_at: new Date().toISOString(),
        device_id: (
          await admin
            .from('devices')
            .select('id')
            .eq('clinic_id', hosp.clinicId)
            .limit(1)
            .single()
        ).data!.id,
        created_by: hosp.staff[0].staffId,
        seq: nextSeq,
      })
      await admin
        .from('clinics')
        .update({ last_seq: nextSeq })
        .eq('id', hosp.clinicId)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(page.getByText('C9-00001')).toBeVisible({ timeout: 15_000 })

      // Bill is 6,500, paid 3,000 + 4,500 = 7,500 (credit 1,000). Correcting 3,000 allows at most 3,000.
      await page
        .locator('div')
        .filter({ hasText: '3,000 XAF' })
        .filter({ has: page.getByRole('button', { name: 'Correct' }) })
        .last()
        .getByRole('button', { name: 'Correct' })
        .click()
      const cdCredit = page.getByRole('dialog')
      await expect(cdCredit.getByLabel('Correct amount')).toBeFocused()
      await page.keyboard.type('3001')
      await cdCredit.getByLabel('Reason').fill('Above old on credit bill')
      await cdCredit.getByRole('button', { name: 'Save correction' }).click()
      await expect(
        cdCredit.getByText(
          'The highest amount allowed is 3,000 XAF. Enter that or less.',
        ),
      ).toBeVisible()
      await cdCredit.getByRole('button', { name: 'Cancel' }).click()
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
