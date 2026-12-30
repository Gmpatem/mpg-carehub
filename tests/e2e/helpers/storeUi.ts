import { expect, type Page } from '@playwright/test'

/** Finds a product by typing in the search of the open pop-up. */
export async function addStockProduct(page: Page, name: string): Promise<void> {
  const popup = page.getByRole('dialog')
  const search = popup.getByPlaceholder(/Find (another )?product/)
  await search.fill(name)
  await page
    .getByRole('option', { name: new RegExp(name, 'i') })
    .first()
    .click()
}

export interface ReceivedLine {
  name: string
  quantity: string
  batch: string
  expiry: string
}

/** Store: a delivery typed by hand, from the stock page back to it. */
export async function receiveStock(
  page: Page,
  delivery: { supplier: string; invoice?: string; lines: ReceivedLine[] },
  beforeSave?: () => Promise<unknown>,
): Promise<void> {
  const popup = page.getByRole('dialog', { name: 'Receive stock' })
  await page.getByRole('button', { name: 'Receive stock' }).click()
  await expect(popup).toBeVisible()
  await popup.getByLabel('Supplier', { exact: true }).fill(delivery.supplier)
  if (delivery.invoice) {
    await popup.getByLabel('Invoice / reference').fill(delivery.invoice)
  }
  for (const line of delivery.lines) {
    await addStockProduct(page, line.name)
    const field = (word: string) =>
      popup.getByLabel(new RegExp(`${line.name}.*${word}`, 'i'))
    await field('Qty').fill(line.quantity)
    await field('Batch no').fill(line.batch)
    await field('Expiry').fill(line.expiry)
  }
  await beforeSave?.()
  await popup.getByRole('button', { name: 'Save delivery' }).click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
}

/** Store: sends products to the pharmacy, from the stock page back to it. */
export async function sendToPharmacy(
  page: Page,
  lines: { name: string; quantity: string }[],
  beforeSend?: () => Promise<unknown>,
): Promise<void> {
  const popup = page.getByRole('dialog', { name: 'Send out stock' })
  await page.getByRole('button', { name: 'Send out', exact: true }).click()
  await expect(popup).toBeVisible()
  await popup.getByRole('combobox', { name: 'Destination' }).click()
  await page.getByRole('option', { name: 'Pharmacy', exact: true }).click()
  for (const line of lines) {
    await addStockProduct(page, line.name)
    await popup
      .getByLabel(new RegExp(`${line.name}.*(Send now|Quantity)`, 'i'))
      .fill(line.quantity)
  }
  await beforeSend?.()
  await popup.getByRole('button', { name: 'Send to pharmacy' }).click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
}
