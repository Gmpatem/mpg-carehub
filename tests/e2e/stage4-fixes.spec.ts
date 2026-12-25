import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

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

      // Engage 4x CPU throttling for Point 1 race check on the very first payment
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

      await page.keyboard.press('F2')
      await page.getByLabel('Full name').fill('Receipt Check Patient')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByRole('textbox', { name: 'Age' }).fill('31')
      await page.getByRole('button', { name: /Save and open bill/i }).click()

      await expect(
        page.getByRole('heading', { name: 'Receipt Check Patient' }),
      ).toBeVisible({ timeout: 15_000 })
      await page
        .getByPlaceholder(/Search services or drugs/i)
        .fill('Special Lab 2025')
      await page.getByRole('option', { name: /Special Lab 2025/i }).click()

      // First payment: 1,000 on 2,025 bill
      await page.keyboard.press('F4')
      const dlg = page.getByRole('dialog')
      await expect(dlg.getByText('The balance is now')).toHaveCount(0)
      await dlg.getByLabel('Amount').fill('1000')
      await dlg.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })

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
      await page.getByRole('button', { name: 'Print again' }).click()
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

      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await page.getByText('Receipt Check Patient').click()
      await expect(
        page.getByRole('button', { name: /Take payment/i }),
      ).toBeVisible()

      // Point 2: Validation errors on balance 1,025
      await page.keyboard.press('F4')
      const dlg2 = page.getByRole('dialog')
      await dlg2.getByLabel('Amount').fill('90000')
      await dlg2.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(
        dlg2.getByText('The balance is 1,025 XAF. Enter that or less.'),
      ).toBeVisible()

      const amt2 = dlg2.getByLabel('Amount')
      await amt2.click()
      await amt2.fill('1025')
      await dlg2.getByLabel('Cash given').click()
      await dlg2.getByLabel('Cash given').fill('500')
      await dlg2.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(
        dlg2.getByText('This is 525 XAF less than the amount to pay.'),
      ).toBeVisible()

      // Empty cash given stays allowed -> second payment 1,025 completes bill
      await dlg2.getByLabel('Cash given').fill('')
      await dlg2.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })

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
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await page.getByText('Receipt Check Patient').click()
      await expect(
        page.getByRole('button', { name: 'Refund' }).first(),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Refund' }).first().click()
      await page.getByLabel('Refund amount').fill('500')
      await page.getByLabel('Reason').fill('Test refund slip')
      await page.getByRole('button', { name: 'Refund and print slip' }).click()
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
      await page.getByRole('link', { name: 'Close the day' }).click()
      const closeBtn = page.getByRole('button', { name: 'Close the day' })
      await expect(closeBtn).toBeVisible()
      const clipCheck = await closeBtn.evaluate((el) => ({
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
      }))
      expect(clipCheck.scrollW).toBeLessThanOrEqual(clipCheck.clientW + 1)

      await page.getByLabel('Cash counted').fill('1525')
      await closeBtn.click()
      await expect(page.getByText('The day is closed')).toBeVisible()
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
      await p1
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await p1.getByRole('button', { name: 'Walk-in sale' }).click()
      await expect(
        p1.getByRole('heading', { name: 'Walk-in sale' }),
      ).toBeVisible()
      await p1.getByRole('link', { name: 'Cashier' }).click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      const { count: walkInCount } = await admin
        .from('visits')
        .select('id', { count: 'exact', head: true })
        .eq('clinic_id', hosp.clinicId)
      expect(walkInCount).toBe(1) // only V-11003

      // Point 3: Returning patient with Nov 3 bill -> "Yes, open this record" opens a NEW bill, shows Older debt + "Open that bill"
      await p1.keyboard.press('F2')
      await p1.getByLabel('Full name').fill('Martha Returning')
      await expect(
        p1.getByRole('button', { name: 'Yes, open this record' }),
      ).toBeVisible()
      await p1.waitForTimeout(700)
      await p1.getByRole('button', { name: 'Yes, open this record' }).click()
      await expect(
        p1.getByRole('heading', { name: 'Martha Returning' }),
      ).toBeVisible()
      // Must NOT have opened V-11003!
      await expect(p1.getByText('V-11003')).toHaveCount(0)
      await expect(p1.getByText(/Older debt/i)).toBeVisible()
      await expect(
        p1.getByRole('button', { name: 'Open that bill' }),
      ).toBeVisible()

      // Point 4: Walk-in sale with buyer name "Mme Ngo" saves buyer_name in the same visit.open op, amount locked
      await p1.getByRole('link', { name: 'Cashier' }).click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await p1
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await p1.getByRole('button', { name: 'Walk-in sale' }).click()
      await p1.getByLabel(/Buyer name/i).fill('Mme Ngo')
      await p1
        .getByPlaceholder(/Search drugs or stock items/i)
        .fill('Zinc Syrup')
      await p1.getByRole('option', { name: /Zinc Syrup/i }).click()
      await p1.getByRole('button', { name: 'Add anyway' }).click()
      await p1.keyboard.press('F4')
      await expect(p1.getByRole('dialog').getByLabel('Amount')).toBeDisabled()
      await p1.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(p1.getByText('Payment saved')).toBeVisible()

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
      await p1.getByRole('button', { name: 'Back to Cashier' }).click()
      await p1.getByPlaceholder(/Search patient name/i).fill('Martha Returning')
      await p1.getByRole('option', { name: /Martha Returning/i }).click()
      await p1.getByRole('button', { name: 'Open that bill' }).click()
      await expect(p1.getByText('V-11003', { exact: true })).toBeVisible()
      await p1.keyboard.press('F4')
      const dlg1 = p1.getByRole('dialog')
      await expect(dlg1.getByLabel('Amount')).toHaveValue('6250')

      // Second computer pays 3,000 on V-11003 while p1 dialog is open
      await p2.getByPlaceholder(/Search patient name/i).fill('Martha Returning')
      await p2.getByRole('option', { name: /Martha Returning/i }).click()
      await p2.getByRole('button', { name: 'Open that bill' }).click()
      await expect(
        p2.getByRole('button', { name: /Take payment/i }),
      ).toBeVisible()
      await p2.keyboard.press('F4')
      const p2Amt = p2.getByRole('dialog').getByLabel('Amount')
      await p2Amt.click()
      await p2Amt.fill('3000')
      await p2.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(p2.getByText('Payment saved')).toBeVisible()

      await expect(dlg1.getByText('The balance is now 3,250 XAF')).toBeVisible({
        timeout: 20_000,
      })
      // Typed amount MUST stay 6250 until "Use new balance" is clicked
      await expect(dlg1.getByLabel('Amount')).toHaveValue('6250')
      await dlg1.getByRole('button', { name: 'Use new balance' }).click()
      await expect(dlg1.getByLabel('Amount')).toHaveValue('3,250')

      // Point 4: Emergency bill with 0 items never shows "Paid"
      await p1.keyboard.press('Escape')
      await p1.getByRole('link', { name: 'Cashier' }).click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await p1
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await p1.getByRole('button', { name: 'Emergency, open bill now' }).click()
      await expect(p1.getByText('Unknown patient').first()).toBeVisible()
      await p1.getByRole('link', { name: 'Cashier' }).click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      const unknownRow = p1.getByRole('row', { name: /Unknown patient/i })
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
      await w1.keyboard.press('F2')
      await w1.getByLabel('Full name').fill('Momo Refund Patient')
      await w1.getByRole('radio', { name: 'Female' }).click()
      await w1.getByRole('textbox', { name: 'Age' }).fill('40')
      await w1.getByRole('button', { name: /Save and open bill/i }).click()
      await w1.getByPlaceholder(/Search services or drugs/i).fill('Lab 5k')
      await w1.getByRole('option', { name: /Lab 5k/i }).click()
      await w1.keyboard.press('F4')
      await w1
        .getByRole('dialog')
        .getByRole('radio', { name: 'MTN MoMo' })
        .click()
      await w1.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(w1.getByText('Payment saved')).toBeVisible()
      await w1.getByRole('button', { name: 'Back to Cashier' }).click()

      await w1.getByText('Momo Refund Patient').click()
      await w1.getByRole('button', { name: 'Refund' }).click()
      const refDlg = w1.getByRole('dialog')
      await expect(
        refDlg.getByRole('radio', { name: 'MTN MoMo' }),
      ).toHaveAttribute('aria-checked', 'true')
      await refDlg.getByRole('radio', { name: 'Cash' }).click()
      const refAmtInput = refDlg.getByLabel('Refund amount')
      await refAmtInput.click()
      await refAmtInput.fill('1000')
      await refDlg.getByLabel('Reason').fill('Cash refund')
      await refDlg
        .getByRole('button', { name: 'Refund and print slip' })
        .click()
      await expect(w1.locator('#root').getByText('C1-00002')).toBeVisible()

      // Point 7: Pay 5,000 Cash on another bill and correct to 500 Cash -> Received 500, Refunds 0, Expected 500
      await w1.getByRole('link', { name: 'Cashier' }).click()
      await expect(w1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await w1
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await w1.getByLabel('Full name').fill('Correction Net Patient')
      await w1.getByRole('radio', { name: 'Male', exact: true }).click()
      await w1.getByRole('textbox', { name: 'Age' }).fill('33')
      await w1.getByRole('button', { name: /Save and open bill/i }).click()
      await w1.getByPlaceholder(/Search services or drugs/i).fill('Lab 5k')
      await w1.getByRole('option', { name: /Lab 5k/i }).click()
      await w1.keyboard.press('F4')
      await w1.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(w1.getByText('Payment saved')).toBeVisible()
      await w1.getByRole('button', { name: 'Back to Cashier' }).click()

      await w1.getByText('Correction Net Patient').click()
      await w1.getByRole('button', { name: 'Correct' }).click()
      const corrDlg = w1.getByRole('dialog')
      await corrDlg.getByLabel(/Right amount/i).fill('500')
      await corrDlg.getByLabel('Reason').fill('One zero too many')
      await corrDlg.getByRole('button', { name: /Save correction/i }).click()
      await expect(
        w1.locator('#root').getByText('500', { exact: true }),
      ).toBeVisible()

      // Check Close the day: Cash = received -500? Wait: 500 (from correction) + 0 (from refund) = received 500, refunds 1000, expected -500! MTN MoMo = 5000 / 0 / 5000
      await w1.getByRole('link', { name: 'Close the day' }).click()
      const cashRow = w1.getByRole('row', { name: /^Cash/i })
      const momoRow = w1.getByRole('row', { name: /MTN MoMo/i })
      await expect(cashRow).toContainText('500')
      await expect(cashRow).toContainText('1,000')
      await expect(cashRow).toContainText('−500')
      await expect(momoRow).toContainText('5,000')
      await expect(momoRow).toContainText('0')

      await w1.getByLabel('Cash counted').fill('0')
      await w1.getByRole('button', { name: 'Close the day' }).click()
      await expect(w1.getByText('The day is closed')).toBeVisible()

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

      // Point 8: Two windows on the same draft -> Pay later in window 1 updates window 2 (2,000, not 4,000)
      await w1.getByRole('button', { name: 'Back to Cashier' }).click()
      await expect(w1.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await w1
        .getByRole('button', { name: /New bill/i })
        .first()
        .click()
      await w1.getByLabel('Full name').fill('Shared Draft Patient')
      await w1.getByRole('radio', { name: 'Female' }).click()
      await w1.getByRole('textbox', { name: 'Age' }).fill('26')
      await w1.getByRole('button', { name: /Save and open bill/i }).click()
      await w1.getByPlaceholder(/Search services or drugs/i).fill('Consult 2k')
      await w1.getByRole('option', { name: /Consult 2k/i }).click()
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

      // Window 2 must drop Unsaved copy and keep total at 2,000 (NOT 4,000)
      await expect(w2.getByText('Unsaved', { exact: true })).toHaveCount(0, {
        timeout: 10_000,
      })
      await expect(w2.getByText('2,000 XAF').first()).toBeVisible()
      await expect(w2.getByText('4,000 XAF')).toHaveCount(0)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
