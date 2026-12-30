import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { seedStoreHospital } from './helpers/storeSeed.js'
import {
  completeBrowserOnboarding,
  deleteE2eHospital,
  dispatchPageScan,
} from './helpers/supabaseE2e.js'

/**
 * Walks through every state of the approved store pictures and photographs it at
 * 1600 × 900. The pictures go to docs/review/store-look only when asked for:
 * PICTURES=1 pnpm exec playwright test store-look-pictures
 */
const DIR = path.resolve(
  process.env.PICTURES
    ? 'docs/review/store-look'
    : 'test-results/store-look-pictures',
)
mkdirSync(DIR, { recursive: true })

async function picture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  // Messages that go away by themselves are not part of the pictures.
  await expect(page.locator('[data-slot="feedback-viewport"]')).toBeHidden({
    timeout: 20_000,
  })
  await page.waitForTimeout(350)
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  )
  const wide = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(wide, `${name} is wider than the window`).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: path.join(DIR, `MPG-CareHub-Stock-${name}.png`),
  })
}

test.use({
  viewport: { width: 1600, height: 900 },
  timezoneId: 'Africa/Douala',
})

const expiry = (months: number) => {
  const now = new Date()
  const then = new Date(now.getFullYear(), now.getMonth() + months, 1)
  return `${String(then.getMonth() + 1).padStart(2, '0')}/${then.getFullYear()}`
}

test.describe('Every state of the approved store pictures', () => {
  test.setTimeout(240_000)

  test('Stock, requests, deliveries and all pop-ups', async ({ page }) => {
    const { hosp } = await seedStoreHospital('pic', { more: 239 })
    const popup = page.getByRole('dialog')
    const choose = async (label: string | RegExp, option: string | RegExp) => {
      await popup.getByRole('combobox', { name: label }).click()
      await page.getByRole('option', { name: option }).first().click()
    }
    const cancel = async () => {
      await popup.getByRole('button', { name: 'Cancel' }).click()
      await expect(popup).toBeHidden()
    }
    try {
      await completeBrowserOnboarding(page, {
        code: hosp.code,
        username: 'store1',
        password: hosp.staff.find((s) => s.username === 'store1')!.password,
        pin: '1234',
        computerName: 'Store 1',
      })
      await expect(page.getByText('Paracetamol').first()).toBeVisible({
        timeout: 30_000,
      })
      await picture(page, 'Workspace-V1')

      // Receive stock, with an unknown barcode and a new product.
      await page.getByRole('button', { name: 'Receive stock' }).click()
      await popup.getByLabel('Supplier').fill('MedSupply Cameroon')
      await popup.getByLabel('Invoice / reference').fill('INV-2026-1901')
      for (const code of ['6201234567100', '6201234567018', '6201234567049']) {
        await dispatchPageScan(page, { code })
        await page.waitForTimeout(550)
      }
      const rows = [
        ['Paracetamol 500 mg', '12', 'PC-2612', expiry(28), '2500'],
        ['Amoxicillin 500 mg', '5', 'AM-2612', expiry(20), '7000'],
        ['Sterile gauze 10 × 10 cm', '50', 'GZ-2612', expiry(19), '350'],
      ] as const
      await choose('Amoxicillin 500 mg Unit', 'Pack of 100')
      for (const [name, qty, batch, date, cost] of rows) {
        await popup.getByLabel(`${name} Qty`).fill(qty)
        await popup.getByLabel(`${name} Batch no.`).fill(batch)
        await popup.getByLabel(`${name} Expiry`).fill(date)
        await popup.getByLabel(`${name} Cost`).fill(cost)
      }
      await picture(page, 'Receive-Modal')
      await dispatchPageScan(page, { code: '6201234567995' })
      await expect(page.getByText('Unrecognized barcode')).toBeVisible()
      await page.getByPlaceholder('Find existing product').fill('parac')
      await page
        .getByRole('option', { name: /Paracetamol/ })
        .first()
        .click()
      await choose(/Which unit/, /Pack of 100/)
      await picture(page, 'Unrecognized-Barcode-Modal')
      await page.getByRole('button', { name: 'Cancel' }).last().click()
      await page.getByRole('button', { name: 'New product' }).click()
      await page.getByLabel('Product name').fill('Paracetamol')
      await page.getByLabel('Strength').fill('1 g')
      await picture(page, 'New-Product-Modal')
      await page.getByRole('button', { name: 'Back to delivery' }).click()
      await popup.getByRole('button', { name: 'Save delivery' }).click()
      await expect(popup).toBeHidden()

      // Product details
      await page.getByText('Paracetamol').first().click()
      await expect(popup.getByText('PC-2604')).toBeVisible()
      await picture(page, 'Product-Details-Modal')
      await popup.getByRole('tab', { name: 'Movements' }).click()
      await expect(popup.getByText('Transfer received')).toBeVisible()
      await picture(page, 'Product-Movements-Modal')
      await popup.getByRole('tab', { name: 'Units & barcodes' }).click()
      await picture(page, 'Units-and-Barcodes')
      await popup.getByRole('button', { name: 'Link barcode' }).click()
      await picture(page, 'Link-Barcode')
      await page.keyboard.press('Escape')
      await popup.getByRole('tab', { name: 'Batches' }).click()
      await popup
        .getByRole('button', { name: /Remove stock/ })
        .first()
        .click()
      await page.getByLabel('Remove quantity').fill('15')
      await page.getByRole('combobox', { name: 'Reason' }).click()
      await page.getByRole('option', { name: 'Damaged' }).click()
      await page.getByLabel('Note').fill('Damaged during handling.')
      await picture(page, 'Remove-Stock-Modal')
      await page.keyboard.press('Escape')
      await popup.getByRole('button', { name: 'Close' }).last().click()
      await expect(popup).toBeHidden()

      // Send out
      await page.getByRole('button', { name: 'Send out' }).click()
      await choose('Destination', 'Ward')
      await popup.getByLabel('Taken by').fill('Nurse Lydia Mbu')
      for (const code of ['6201234567049', '6201234567063']) {
        await dispatchPageScan(page, { code })
        await page.waitForTimeout(550)
      }
      await popup.getByLabel(/Sterile gauze.*Quantity/).fill('12')
      await popup.getByLabel(/IV giving set.*Quantity/).fill('5')
      await popup.getByLabel('Note (optional)').fill('Ward supplies')
      await picture(page, 'Send-to-Department-Modal')
      await cancel()
      await page.getByRole('button', { name: 'Send out' }).click()
      await choose('Destination', 'Return to store')
      await dispatchPageScan(page, { code: '6201234567001' })
      await popup.getByLabel(/Paracetamol.*Return qty/).fill('20')
      await popup
        .getByLabel('Note (optional)')
        .fill('Return excess stock to the store.')
      await picture(page, 'Return-to-Store-Modal')
      await cancel()

      // Pharmacy requests
      await page.getByRole('tab', { name: /Pharmacy requests/ }).click()
      await expect(page.getByText('Prepare transfer')).toBeVisible()
      await picture(page, 'Pharmacy-Requests')
      await page.getByRole('button', { name: 'Prepare transfer' }).click()
      await expect(popup.getByText('PC-2604')).toBeVisible()
      await picture(page, 'Send-to-Pharmacy-Modal')
      await cancel()
      await page.getByRole('button', { name: 'Close request' }).click()
      await popup
        .getByLabel('Reason')
        .fill('Requested product is out of stock.')
      await picture(page, 'Close-Request-Modal')
      await cancel()

      // Deliveries
      await page.getByRole('tab', { name: 'Deliveries' }).click()
      await expect(page.getByText('HL-732')).toBeVisible()
      await picture(page, 'Deliveries')
      await page
        .getByRole('row', { name: /INV-2026-1901/ })
        .getByRole('button', { name: 'Open' })
        .click()
      await popup.getByLabel(/Amoxicillin.*Correct quantity/).fill('4')
      await popup
        .getByLabel('Correction reason')
        .fill('One pack was missing from the delivery.')
      await picture(page, 'Delivery-Correction-Modal')
      await cancel()

      // Count stock
      await page.getByRole('button', { name: 'Count stock' }).click()
      await expect(page.getByText('Physical count').first()).toBeVisible()
      for (const [name, value] of [
        ['Paracetamol 500 mg PC-2604', '640'],
        ['Paracetamol 500 mg PC-2609', '600'],
        ['Amoxicillin 500 mg AM-2608', '45'],
        ['Ceftriaxone 1 g CF-2602', '86'],
        ['Sterile gauze 10 × 10 cm GZ-2607', '180'],
        ['IV giving set Standard IV-2602', '70'],
      ] as const) {
        await page.getByLabel(`${name} Physical count`).fill(value)
      }
      await page.getByText('Back to stock').scrollIntoViewIfNeeded()
      await picture(page, 'Count-Physical')
      await page.getByRole('button', { name: 'Add batch' }).click()
      await dispatchPageScan(page, { code: '6201234567001' })
      await popup.getByLabel('Batch number').fill('PC-2701')
      await popup.getByLabel('Expiry (MM/YYYY)').fill(expiry(28))
      await popup.getByLabel('Physical count').fill('50')
      await picture(page, 'Count-Add-Batch-Modal')
      await cancel()
      await page.getByRole('button', { name: 'Compare counts' }).click()
      for (const [name, reason] of [
        ['Amoxicillin 500 mg', 'Not known'],
        ['IV giving set Standard', 'Broken / expired'],
      ] as const) {
        await page.getByRole('combobox', { name: `${name} Reason` }).click()
        await page.getByRole('option', { name: reason }).click()
      }
      await expect(page.getByText('Online · ready to save')).toBeVisible({
        timeout: 20_000,
      })
      await picture(page, 'Count-Compare')
      await page.getByRole('button', { name: 'Save count' }).click()
      await expect(page.getByText('Count saved. 2 differences.')).toBeVisible()
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Opening counts', async ({ page }) => {
    const { hosp } = await seedStoreHospital('open', { opening: true, more: 3 })
    try {
      await completeBrowserOnboarding(page, {
        code: hosp.code,
        username: 'store1',
        password: hosp.staff.find((s) => s.username === 'store1')!.password,
        pin: '1234',
        computerName: 'Store 1',
      })
      await page
        .getByRole('button', { name: 'Enter counts' })
        .click({ timeout: 30_000 })
      for (const [name, store, pharmacy, batch, months] of [
        ['Paracetamol 500 mg', '640', '220', 'PC-2604', 16],
        ['Amoxicillin 500 mg', '48', '120', 'AM-2608', 20],
        ['Ceftriaxone 1 g', '86', '22', 'CF-2602', 2],
      ] as const) {
        await page.getByLabel(`${name} Store`).fill(store)
        await page.getByLabel(`${name} Pharmacy`).fill(pharmacy)
        await page.getByLabel(`${name} Batch`).fill(batch)
        await page.getByLabel(`${name} Expiry`).fill(expiry(months))
      }
      await picture(page, 'Opening-Counts')
      await page.getByRole('button', { name: 'Save Ceftriaxone 1 g' }).click()
      await expect(page.getByText('Ceftriaxone 1 g saved.')).toBeVisible()
      await expect(
        page.getByText('11 products need opening counts'),
      ).toBeVisible()
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })
})
