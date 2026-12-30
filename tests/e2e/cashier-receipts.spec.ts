import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import {
  expect,
  test,
  type Download,
  type Page,
} from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  chooseLanguage,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  openSettings,
} from './helpers/supabaseE2e.js'
import {
  addBillItem,
  goToPayment,
  openPaymentAction,
  takeCash,
} from './helpers/cashierUi.js'

async function fixture(office = false) {
  const hospital = await createE2eHospital({
    code: `receipt-${randomUUID().slice(0, 8)}`,
    name: 'Cedar Receipt Test Hospital',
    shortName: 'Cedar Receipt Test',
    staffSpecs: [
      {
        username: 'cashier',
        full_name: 'Nora Test',
        roles: office ? ['cashier', 'admin'] : ['cashier'],
        must_change_password: false,
      },
    ],
  })
  const admin = makeE2eAdminClient()
  const actor = hospital.staff.find((s) => s.username === 'cashier')!
  const base = {
    clinic_id: hospital.clinicId,
    created_by: actor.staffId,
    seq: 1,
  }
  const product = randomUUID(),
    unit = randomUUID(),
    batch = randomUUID()
  const must = (r: { error: unknown }) => {
    if (r.error) throw r.error
  }
  must(
    await admin.from('services').insert({
      ...base,
      id: randomUUID(),
      name: 'Test consultation',
      category: 'consultation',
      price: 2000,
      active: true,
    }),
  )
  must(
    await admin.from('products').insert({
      ...base,
      id: product,
      name: 'Test capsules',
      strength: '500 mg',
      form: 'capsule',
      category: 'medicine',
      smallest_unit_name: 'capsule',
      low_stock_level: 0,
      active: true,
    }),
  )
  must(
    await admin.from('product_units').insert({
      ...base,
      id: unit,
      product_id: product,
      name: 'capsule',
      size: 1,
      selling_price: 50,
      active: true,
    }),
  )
  must(
    await admin.from('product_barcodes').insert({
      ...base,
      id: randomUUID(),
      product_id: product,
      unit_id: unit,
      code: '00000012345670',
      active: true,
    }),
  )
  must(
    await admin.from('batches').insert({
      ...base,
      id: batch,
      product_id: product,
      batch_number: 'TEST',
      expiry_date: '2035-12-31',
      is_not_known: false,
    }),
  )
  must(
    await admin.from('stock_levels').insert({
      ...base,
      id: randomUUID(),
      product_id: product,
      batch_id: batch,
      location: 'pharmacy',
      quantity: 100,
    }),
  )
  return { hospital, admin, actor }
}

async function checkPdf(download: Download) {
  expect(download.suggestedFilename()).toMatch(/^C\d+-\d+\.pdf$/)
  const file = await download.path()
  expect(file).not.toBeNull()
  const bytes = readFileSync(file!)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  const pdf = await PDFDocument.load(bytes)
  expect(pdf.getPageCount()).toBeGreaterThan(0)
  expect(pdf.getPage(0).getWidth()).toBeCloseTo((80 / 25.4) * 72, 1)
  mkdirSync('test-results/cashier-receipts', { recursive: true })
  copyFileSync(
    file!,
    `test-results/cashier-receipts/${download.suggestedFilename()}`,
  )
}

async function payConsultation(page: Page, name: string) {
  await page.getByRole('button', { name: 'New bill F2', exact: true }).click()
  const popup = page.getByRole('dialog', { name: 'New bill', exact: true })
  await popup.getByRole('tab', { name: 'New patient', exact: true }).click()
  await popup.getByLabel('Full name').fill(name)
  await popup.getByRole('radio', { name: 'Female', exact: true }).click()
  await popup.getByRole('textbox', { name: 'Age', exact: true }).fill('32')
  await popup.getByRole('button', { name: 'Use patient', exact: true }).click()
  await expect(
    popup.getByRole('button', { name: 'Change patient', exact: true }),
  ).toBeVisible()
  await addBillItem(popup, 'Test consultation')
  await goToPayment(page)
  await takeCash(page, '2500')
}

test('PDFs download automatically, receipt retry never charges again, and paid/refunded walk-ins reject additions', async ({
  browser,
}) => {
  test.setTimeout(180000)
  const { hospital, admin, actor } = await fixture()
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message))
  await page.addInitScript(() => {
    ;(window as unknown as { printCalls: number }).printCalls = 0
    window.print = () => {
      ;(window as unknown as { printCalls: number }).printCalls += 1
      window.dispatchEvent(new Event('afterprint'))
    }
  })
  try {
    await completeBrowserOnboarding(page, {
      code: hospital.code,
      username: actor.username,
      password: actor.password,
      pin: '1234',
    })
    await page.route('**/fonts/inter-pdf.ttf', (route) =>
      route.fulfill({ status: 503, body: 'Test font outage' }),
    )
    await payConsultation(page, 'Élodie Nguema Test')
    await expect(
      page.getByText('Receipt needs attention', { exact: true }),
    ).toBeVisible()
    const countPayments = async () => {
      const result = await admin
        .from('payments')
        .select('id', { count: 'exact', head: true })
        .eq('clinic_id', hospital.clinicId)
      if (result.error) throw result.error
      return result.count
    }
    await expect.poll(countPayments).toBe(1)
    await page.unroute('**/fonts/inter-pdf.ttf')
    const recovered = page.waitForEvent('download')
    await page
      .getByRole('button', { name: 'Retry receipt', exact: true })
      .click()
    await checkPdf(await recovered)
    await expect(
      page.getByText('Receipt download started.', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Print receipt again', exact: true }),
    ).toHaveCount(0)
    expect(await countPayments()).toBe(1)
    expect(
      await page.evaluate(
        () => (window as unknown as { printCalls: number }).printCalls,
      ),
    ).toBe(0)
    await page.screenshot({
      path: 'test-results/cashier-receipts/payment-saved.png',
      animations: 'disabled',
    })
    await page.keyboard.press('F2')
    const sale = page.getByRole('dialog', { name: 'New bill', exact: true })
    await sale.getByRole('tab', { name: 'Walk-in', exact: true }).click()
    await addBillItem(sale, 'Test capsules')
    await goToPayment(page)
    const receipt = page.waitForEvent('download')
    await takeCash(page, '100')
    await checkPdf(await receipt)
    const bill = page.locator('[data-slot="ws-bill"]')
    await expect(bill.getByText('Paid', { exact: true })).toBeVisible()
    await expect(
      bill.getByRole('combobox', { name: 'Add service or scan' }),
    ).toHaveCount(0)
    await expect(
      bill.getByText(
        'This walk-in sale is closed. Start a new sale for additional items.',
      ),
    ).toBeVisible()
    await page.keyboard.type('12345670', { delay: 10 })
    await page.keyboard.press('Enter')
    const scanPopup = page.getByRole('dialog')
    await expect(scanPopup).toBeVisible()
    await scanPopup.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(
      bill.getByRole('row').filter({ hasText: 'Test capsules' }),
    ).toHaveCount(1)
    await openPaymentAction(page, 'Refund')
    await page.getByRole('dialog').getByLabel('Amount to refund').fill('50')
    await page.getByRole('dialog').getByLabel('Reason').fill('Test full refund')
    const refundReceipt = page.waitForEvent('download')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Confirm refund', exact: true })
      .click()
    await checkPdf(await refundReceipt)
    await expect(
      bill.getByRole('combobox', { name: 'Add service or scan' }),
    ).toHaveCount(0)
    await expect.poll(countPayments).toBe(3)
    expect(errors).toEqual([])
    mkdirSync('test-results/cashier-receipts', { recursive: true })
    await page.screenshot({
      path: 'test-results/cashier-receipts/paid-walk-in-locked.png',
      animations: 'disabled',
    })
    await chooseLanguage(page, 'Français')
    await page.screenshot({
      path: 'test-results/cashier-receipts/paid-walk-in-fr.png',
      animations: 'disabled',
    })
  } finally {
    await context.close()
    await deleteE2eHospital(hospital.code)
  }
})

test('printer mode keeps an automatic PDF backup and works offline without repeating a payment', async ({
  browser,
}) => {
  test.setTimeout(180000)
  const { hospital, actor, admin } = await fixture(true)
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    ;(window as unknown as { printCalls: number }).printCalls = 0
    window.print = () => {
      ;(window as unknown as { printCalls: number }).printCalls += 1
      window.dispatchEvent(new Event('afterprint'))
    }
  })
  try {
    await completeBrowserOnboarding(page, {
      code: hospital.code,
      username: actor.username,
      password: actor.password,
      pin: '1234',
    })
    await openSettings(page, 'Computers')
    await page
      .getByRole('radio', {
        name: 'Receipt printer and PDF backup',
        exact: true,
      })
      .click()
    await expect(
      page.getByRole('radio', {
        name: 'Receipt printer and PDF backup',
        exact: true,
      }),
    ).toBeChecked()
    mkdirSync('test-results/cashier-receipts', { recursive: true })
    await page.screenshot({
      path: 'test-results/cashier-receipts/printer-setting.png',
      animations: 'disabled',
    })
    await page.getByRole('link', { name: /^Cashier(?:\s*\d+)?$/ }).click()
    const [first] = await Promise.all([
      page.waitForEvent('download'),
      payConsultation(page, 'Nora Online Test'),
    ])
    await checkPdf(first)
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { printCalls: number }).printCalls,
        ),
      )
      .toBe(1)
    await context.setOffline(true)
    const [second] = await Promise.all([
      page.waitForEvent('download'),
      payConsultation(page, 'Nora Offline Test'),
    ])
    await checkPdf(second)
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { printCalls: number }).printCalls,
        ),
      )
      .toBe(2)
    await expect(
      page.getByRole('button', { name: 'Print receipt again', exact: true }),
    ).toHaveCount(0)
    await context.setOffline(false)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('payments')
              .select('id', { count: 'exact', head: true })
              .eq('clinic_id', hospital.clinicId)
          ).count,
      )
      .toBe(2)
  } finally {
    await context.close()
    await deleteE2eHospital(hospital.code)
  }
})
