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

      // Helper to open a new patient bill with one service
      const openNewBillWithService = async (
        patientName: string,
        serviceName: string,
      ) => {
        await page.getByRole('link', { name: 'Cashier' }).click()
        await expect(
          page.getByRole('heading', { name: 'Cashier' }),
        ).toBeVisible()
        await page.getByRole('button', { name: /New bill F2/i }).click()
        await expect(
          page.getByRole('heading', { name: 'New patient' }),
        ).toBeVisible()
        await page.getByLabel('Full name').fill(patientName)
        await page.getByRole('radio', { name: 'Female' }).click()
        await page.getByLabel('Age', { exact: true }).fill('28')
        await page.getByRole('button', { name: /Save and open bill/i }).click()
        await expect(
          page.getByRole('heading', { name: patientName }),
        ).toBeVisible()
        const searchBox = page.getByPlaceholder(/Search services or drugs/i)
        await searchBox.fill(serviceName)
        await page
          .getByRole('option', { name: new RegExp(serviceName) })
          .click()
        await expect(
          page.locator('table tbody tr').filter({ hasText: serviceName }),
        ).toBeVisible()
      }

      // --- Point 3: real key presses in Take payment (F4 + Tab back + second click) & Refund ---
      await openNewBillWithService('Typing Test Patient', 'Checkup 5000')
      await page.keyboard.press('F4')
      const payDialog = page.getByRole('dialog')
      const amtInput = payDialog.getByLabel('Amount')
      await expect(amtInput).toBeFocused()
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
      await payDialog
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(page.getByText('Payment saved')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // Refund amount: click replaces prefilled amount via real key presses
      await page
        .locator('table tbody tr')
        .filter({ hasText: '3,000' })
        .first()
        .getByRole('button', { name: 'Refund' })
        .click()
      const refundDialog = page.getByRole('dialog')
      const refundInput = refundDialog.getByLabel('Refund amount')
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
        await page.keyboard.press('F4')
        const pd = page.getByRole('dialog')
        await expect(pd.getByLabel('Amount')).toBeFocused()
        await page.keyboard.type('3000')
        await pd
          .getByRole('button', { name: /Save and print receipt/i })
          .click()
        await expect(page.getByText('Payment saved')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)

        await page
          .locator('table tbody tr')
          .filter({ hasText: '3,000' })
          .first()
          .getByRole('button', { name: 'Correct' })
          .click()
        const cd = page.getByRole('dialog')
        await expect(cd.getByLabel(/Right amount/i)).toBeFocused()
        await page.keyboard.type('500')
        await cd.getByLabel('Reason').fill(`Fix #${i}`)

        const beforeCount = await page.evaluate(
          () =>
            (window as unknown as { __printedPapers: string[] }).__printedPapers
              .length,
        )
        await cd
          .getByRole('button', { name: /Save correction and print slip/i })
          .click()
        await expect
          .poll(async () =>
            page.evaluate(
              () =>
                (window as unknown as { __printedPapers: string[] })
                  .__printedPapers.length,
            ),
          )
          .toBeGreaterThan(beforeCount)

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
            .locator('table')
            .nth(1)
            .locator('tbody tr')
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
      await page.keyboard.press('F4')
      const pd65 = page.getByRole('dialog')
      await expect(pd65.getByLabel('Amount')).toBeFocused()
      await page.keyboard.type('3000')
      await pd65
        .getByRole('button', { name: /Save and print receipt/i })
        .click()
      await expect(page.getByText('Payment saved')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      await page
        .locator('table tbody tr')
        .filter({ hasText: '3,000' })
        .first()
        .getByRole('button', { name: 'Correct' })
        .click()
      const cdCap = page.getByRole('dialog')
      await expect(cdCap.getByLabel(/Right amount/i)).toBeFocused()
      await page.keyboard.type('90000')
      await cdCap.getByLabel('Reason').fill('Too large')
      await cdCap
        .getByRole('button', { name: /Save correction and print slip/i })
        .click()
      await expect(
        cdCap.getByText(
          'The highest amount allowed is 6,500 XAF. Enter that or less.',
        ),
      ).toBeVisible()
      await expect(cdCap).toBeVisible()
      await cdCap.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByText('Credit to give back')).toHaveCount(0)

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
        .locator('table tbody tr')
        .filter({ hasText: '3,000' })
        .first()
        .getByRole('button', { name: 'Correct' })
        .click()
      const cdCredit = page.getByRole('dialog')
      await expect(cdCredit.getByLabel(/Right amount/i)).toBeFocused()
      await page.keyboard.type('3001')
      await cdCredit.getByLabel('Reason').fill('Above old on credit bill')
      await cdCredit
        .getByRole('button', { name: /Save correction and print slip/i })
        .click()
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
