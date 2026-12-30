import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { seedStoreHospital, type StoreSeed } from './helpers/storeSeed.js'
import { addStockProduct } from './helpers/storeUi.js'
import {
  chooseLanguage,
  completeBrowserOnboarding,
  deleteE2eHospital,
  dispatchPageScan,
  makeE2eAdminClient,
} from './helpers/supabaseE2e.js'

const DIR = 'test-results/store-look'
mkdirSync(DIR, { recursive: true })

test.use({
  viewport: { width: 1600, height: 900 },
  timezoneId: 'Africa/Douala',
})

const signIn = async (page: Page, { hosp }: StoreSeed, username = 'store1') => {
  await completeBrowserOnboarding(page, {
    code: hosp.code,
    username,
    password: hosp.staff.find((s) => s.username === username)!.password,
    pin: '1234',
    computerName: 'Store 1',
  })
}

/** Pieces that the server has in one place. */
const onServer = async (seed: StoreSeed, name: string, location: string) => {
  const { data } = await makeE2eAdminClient()
    .from('stock_levels')
    .select('quantity')
    .eq('product_id', seed.productId(name))
    .eq('location', location)
  return (data ?? []).reduce((sum, r) => sum + Number(r.quantity), 0)
}
const expectOnServer = (
  seed: StoreSeed,
  name: string,
  location: string,
  quantity: number,
) =>
  expect
    .poll(() => onServer(seed, name, location), { timeout: 25_000 })
    .toBe(quantity)

test.describe('The store workspace does every task of the store', () => {
  test.setTimeout(180_000)

  test('receives, links a barcode, adds a product and corrects', async ({
    page,
  }) => {
    const seed = await seedStoreHospital('recv')
    try {
      await signIn(page, seed)
      const popup = page.getByRole('dialog')
      await page
        .getByRole('button', { name: 'Receive stock' })
        .click({ timeout: 30_000 })
      await expect(popup).toBeVisible()

      // An unknown barcode is linked to the pack and lands in the delivery.
      await dispatchPageScan(page, { code: '6201234567995' })
      await page.getByPlaceholder('Find existing product').fill('ibu')
      await page
        .getByRole('option', { name: /Ibuprofen/ })
        .first()
        .click()
      await page.getByRole('combobox', { name: /Which unit/ }).click()
      await page.getByRole('option', { name: /Pack of 100/ }).click()
      await page.getByRole('button', { name: 'Link & add' }).click()
      const field = (name: string) =>
        popup.getByLabel(`Ibuprofen 400 mg ${name}`)
      await expect(field('Qty')).toHaveValue('1')
      await page.waitForTimeout(600)
      await dispatchPageScan(page, { code: '6201234567995' })
      await expect(field('Qty')).toHaveValue('2')

      // Nothing is saved before the red fields are filled.
      await popup.getByRole('button', { name: 'Save delivery' }).click()
      await expect(popup.getByText(/fields in red/)).toBeVisible()
      await popup.getByLabel('Supplier').fill('MedSupply')
      await popup.getByLabel('Invoice / reference').fill('INV-77')
      await field('Batch no.').fill('ib-9')
      await field('Expiry').fill('082030')
      await expect(field('Expiry')).toHaveValue('08/2030')

      // A product that is not in the catalogue yet
      await popup.getByRole('button', { name: 'New product' }).click()
      await page.getByLabel('Product name').fill('Hydrocortisone')
      await page.getByLabel('Strength').fill('100 mg')
      for (const [label, option] of [
        ['Form', 'Injection'],
        ['Smallest stock unit', 'Vial'],
        ['Pack unit (optional)', 'Box'],
      ] as const) {
        await page.getByRole('combobox', { name: label }).click()
        await page.getByRole('option', { name: option, exact: true }).click()
      }
      await page.getByLabel('Units per pack').fill('10')
      await page.getByRole('button', { name: 'Create product' }).click()
      const cort = (name: string) =>
        popup.getByLabel(`Hydrocortisone 100 mg ${name}`)
      await cort('Qty').fill('3')
      await cort('Batch no.').fill('HC-1')
      await cort('Expiry').fill('05/2029')

      // The pop-up may close: the draft waits, also after a reload.
      await page.keyboard.press('Escape')
      await expect(popup).toBeHidden()
      await page.reload()
      await page.getByRole('button', { name: /Jean Nfor/ }).click()
      await page.keyboard.type('1234')
      await page
        .getByRole('button', { name: 'Open', exact: true })
        .first()
        .click({ timeout: 30_000 })
      await expect(field('Batch no.')).toHaveValue(/ib-9/i)
      await expect(cort('Qty')).toHaveValue('3')
      await popup.getByRole('button', { name: 'Save delivery' }).click()
      await expect(popup).toBeHidden()
      await expectOnServer(seed, 'Ibuprofen', 'store', 840)
      await expect(page.getByText('Hydrocortisone')).toBeVisible()

      // One pack was missing: the correction works in packs.
      await page.getByRole('tab', { name: 'Deliveries' }).click()
      await page
        .getByRole('row', { name: /INV-77/ })
        .getByRole('button', { name: 'Open' })
        .click()
      const correct = popup.getByLabel(/Ibuprofen.*Correct quantity/)
      await expect(correct).toHaveValue('2')
      await correct.fill('1')
      await expect(popup.getByText('−1 pack')).toBeVisible()
      await popup.getByRole('button', { name: 'Save correction' }).click()
      await expect(correct).toBeVisible()
      await popup.getByLabel('Correction reason').fill('One pack missing')
      await popup.getByRole('button', { name: 'Save correction' }).click()
      await expect(
        page.getByRole('row', { name: /INV-77/ }).getByText('Corrected'),
      ).toBeVisible()
      await expectOnServer(seed, 'Ibuprofen', 'store', 740)
    } finally {
      await deleteE2eHospital(seed.hosp.code)
    }
  })

  test('sends out, takes back, removes and answers a request', async ({
    page,
  }) => {
    const seed = await seedStoreHospital('send')
    try {
      await signIn(page, seed)
      const popup = page.getByRole('dialog')
      const sendOut = async (place: string) => {
        await page
          .getByRole('button', { name: 'Send out', exact: true })
          .click({ timeout: 30_000 })
        await popup.getByRole('combobox', { name: 'Destination' }).click()
        await page.getByRole('option', { name: place }).click()
      }

      // The request of the pharmacy, oldest batch first
      await page.getByRole('tab', { name: /Pharmacy requests/ }).click()
      await page.getByRole('button', { name: 'Prepare transfer' }).click()
      await expect(popup.getByLabel(/Paracetamol.*Send now/)).toHaveValue('100')
      await popup.getByRole('button', { name: 'Send to pharmacy' }).click()
      await expect(popup).toBeHidden()
      await expect(page.getByText('1 awaiting action')).toBeVisible()
      await expectOnServer(seed, 'Paracetamol', 'store', 1140)
      await expectOnServer(seed, 'Paracetamol', 'pharmacy', 420)

      // The other one cannot be supplied; a reason is needed.
      await page.getByRole('button', { name: 'Close request' }).click()
      await popup.getByRole('button', { name: 'Close request' }).click()
      await expect(popup).toBeVisible()
      await popup.getByLabel('Reason').fill('Out of stock')
      await popup.getByRole('button', { name: 'Close request' }).click()
      await expect(page.getByText('No open requests.')).toBeVisible()

      // Ward: somebody takes it by name
      await page.getByRole('tab', { name: 'Stock', exact: true }).click()
      await sendOut('Ward')
      await addStockProduct(page, 'Sterile gauze')
      await popup.getByLabel(/Sterile gauze.*Quantity/).fill('12')
      await popup.getByRole('button', { name: 'Confirm send out' }).click()
      await expect(popup.getByText(/who takes these items/)).toBeVisible()
      await popup.getByLabel('Taken by').fill('Nurse Lydia')
      await popup.getByRole('button', { name: 'Confirm send out' }).click()
      await expect(popup).toBeHidden()
      await expectOnServer(seed, 'Sterile gauze', 'store', 148)

      // Back from the pharmacy
      await sendOut('Return to store')
      await addStockProduct(page, 'Ibuprofen')
      await popup.getByRole('combobox', { name: /Ibuprofen.*Unit/ }).click()
      await page.getByRole('option', { name: 'Tablet', exact: true }).click()
      await popup.getByLabel(/Ibuprofen.*Return qty/).fill('20')
      await popup.getByRole('button', { name: 'Confirm return' }).click()
      await expect(popup).toBeHidden()
      await expectOnServer(seed, 'Ibuprofen', 'pharmacy', 170)
      await expectOnServer(seed, 'Ibuprofen', 'store', 660)

      // More than the store has: the app asks before it goes on.
      await sendOut('Ward')
      await popup.getByLabel('Taken by').fill('Nurse Lydia')
      await addStockProduct(page, 'IV giving')
      await popup.getByLabel(/IV giving.*Quantity/).fill('100')
      await popup.getByRole('button', { name: 'Confirm send out' }).click()
      await page.getByRole('button', { name: 'Go back' }).last().click()
      await popup.getByRole('button', { name: 'Cancel' }).click()
      await expect(popup).toBeHidden()

      // A damaged box leaves the stock. The search opens the product.
      await dispatchPageScan(page, { code: '6201234567070' })
      await popup.getByRole('button', { name: 'Remove stock' }).click()
      await page.getByLabel('Remove quantity').fill('30')
      await page.getByRole('combobox', { name: 'Reason' }).click()
      await page.getByRole('option', { name: 'Damaged' }).click()
      await page.getByLabel('Note').fill('Wet box')
      await expect(
        page.getByText('Store after removal: 400 tablets'),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Confirm removal' }).click()
      await expectOnServer(seed, 'Metronidazole', 'store', 400)
    } finally {
      await deleteE2eHospital(seed.hosp.code)
    }
  })

  test('counts blind, offline and online, one draft for each place', async ({
    page,
  }) => {
    const seed = await seedStoreHospital('count')
    try {
      await signIn(page, seed)
      await page
        .getByRole('button', { name: 'Count stock' })
        .click({ timeout: 30_000 })
      const count = (name: string) => page.getByLabel(`${name} Physical count`)
      await count('Ceftriaxone 1 g CF-2602').fill('80')
      // The figure of the system stays hidden.
      const ceftriaxone = page.getByRole('row', { name: /Ceftriaxone/ })
      await expect(ceftriaxone).toBeVisible()
      await expect(ceftriaxone).not.toContainText('86')

      // The other place has a count of its own.
      await page.getByRole('combobox', { name: 'Location' }).click()
      await page.getByRole('option', { name: 'Pharmacy' }).click()
      await expect(count('Ceftriaxone 1 g CF-2602')).toHaveValue('')
      await count('Ceftriaxone 1 g CF-2602').fill('22')
      await page.getByRole('combobox', { name: 'Location' }).click()
      await page.getByRole('option', { name: 'Store' }).click()
      await expect(count('Ceftriaxone 1 g CF-2602')).toHaveValue('80')

      // Two packs and 5 pieces
      await page.getByLabel('Amoxicillin 500 mg Unit').click()
      await page.getByRole('option', { name: 'Pack of 100' }).click()
      await page
        .getByLabel('Amoxicillin 500 mg AM-2608 Physical count capsules')
        .fill('48')

      // A box with a batch that the system does not know
      await page.getByRole('button', { name: 'Add batch' }).click()
      const popup = page.getByRole('dialog')
      await popup.getByLabel('Product').fill('metro')
      await page.getByRole('option', { name: /Metronidazole/ }).click()
      await popup.getByLabel('Batch number').fill('mz-new')
      await popup.getByLabel('Expiry (MM/YYYY)').fill('032030')
      await popup.getByLabel('Physical count').fill('50')
      await popup.getByRole('button', { name: 'Add batch' }).click()
      await expect(count('Metronidazole 500 mg MZ-NEW')).toHaveValue('50')

      await page.getByRole('button', { name: 'Compare counts' }).click()
      await expect(ceftriaxone).toContainText('86')
      await expect(page.getByText('1 matched · 2 discrepancies')).toBeVisible()

      const save = page.getByRole('button', { name: 'Save count' })
      await page.context().setOffline(true)
      await expect(save).toBeDisabled({ timeout: 20_000 })
      await page.context().setOffline(false)
      await expect(save).toBeEnabled({ timeout: 60_000 })
      await save.click()
      await expect(page.getByText(/reason for every difference/)).toBeVisible()
      for (const name of ['Ceftriaxone 1 g', 'Metronidazole 500 mg']) {
        await page.getByRole('combobox', { name: `${name} Reason` }).click()
        await page.getByRole('option', { name: 'Not known' }).click()
      }
      await save.click()
      await expect(page.getByText('Count saved. 2 differences.')).toBeVisible()
      await expectOnServer(seed, 'Ceftriaxone', 'store', 80)
      await expectOnServer(seed, 'Metronidazole', 'store', 480)
      await expectOnServer(seed, 'Amoxicillin', 'store', 48)
      await expectOnServer(seed, 'Ceftriaxone', 'pharmacy', 22)

      // The count of the pharmacy is still there.
      await page.getByRole('button', { name: 'Count stock' }).click()
      await page.getByRole('combobox', { name: 'Location' }).click()
      await page.getByRole('option', { name: 'Pharmacy' }).click()
      await expect(count('Ceftriaxone 1 g CF-2602')).toHaveValue('22')
    } finally {
      await deleteE2eHospital(seed.hosp.code)
    }
  })

  test('works offline and sends later', async ({ page }) => {
    const seed = await seedStoreHospital('off')
    try {
      await signIn(page, seed)
      await expect(page.getByText('Paracetamol').first()).toBeVisible({
        timeout: 30_000,
      })
      await page.context().setOffline(true)
      const popup = page.getByRole('dialog')
      await page.getByRole('button', { name: 'Receive stock' }).click()
      await popup.getByLabel('Supplier').fill('MedSupply')
      await addStockProduct(page, 'Syringe')
      await popup.getByLabel(/Syringe.*Qty/).fill('60')
      await popup.getByLabel(/Syringe.*Batch/).fill('SY-9')
      await popup.getByLabel(/Syringe.*Expiry/).fill('01/2030')
      await popup.getByRole('button', { name: 'Save delivery' }).click()
      await expect(popup).toBeHidden()
      await expect(
        page.getByRole('row', { name: /Syringe/ }).getByText('60'),
      ).toBeVisible()
      await page.screenshot({ path: `${DIR}/offline.png` })
      await page.context().setOffline(false)
      await expectOnServer(seed, 'Syringe', 'store', 60)
    } finally {
      await deleteE2eHospital(seed.hosp.code)
    }
  })

  for (const [name, width, height, language] of [
    ['phone', 390, 780, 'fr'],
    ['small', 1024, 640, 'fr'],
    ['laptop', 1366, 768, 'en'],
    ['tall', 1695, 1420, 'en'],
  ] as const) {
    test(`fits a ${name} window (${language})`, async ({ page }) => {
      const seed = await seedStoreHospital(name, { more: 40 })
      const fr = language === 'fr'
      const say = (en: string, french: string) => (fr ? french : en)
      const popup = page.getByRole('dialog')
      try {
        await signIn(page, seed)
        await expect(page.getByText('Paracetamol').first()).toBeVisible({
          timeout: 30_000,
        })
        if (fr) await chooseLanguage(page, 'Français')
        await page.setViewportSize({ width, height })
        /** Nothing hangs over the edge, and the last button can be reached. */
        const check = async (state: string, button?: string) => {
          await page.waitForTimeout(350)
          await page.screenshot({ path: `${DIR}/${name}-${state}.png` })
          const wide = await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          )
          expect(wide, state).toBeLessThanOrEqual(1)
          const cut = await page.evaluate(() =>
            [...document.querySelectorAll('td, [role=dialog] *')]
              .filter((el) => {
                const r = el.getBoundingClientRect()
                return (
                  !el.closest('thead') &&
                  r.width > 0 &&
                  r.right > window.innerWidth + 1
                )
              })
              .map((el) => el.outerHTML.slice(0, 120)),
          )
          expect(cut, state).toEqual([])
          if (!button) return
          await expect(
            page.getByRole('button', { name: button, exact: true }).last(),
          ).toBeInViewport({ ratio: 0.9 })
        }
        const cancel = async () => {
          await popup
            .getByRole('button', { name: say('Cancel', 'Annuler') })
            .click()
          await expect(popup).toBeHidden()
        }
        await check('list')
        await page
          .getByRole('button', {
            name: say('Receive stock', 'Recevoir du stock'),
          })
          .first()
          .click()
        await expect(popup).toBeVisible()
        for (const code of ['6201234567100', '6201234567049']) {
          await dispatchPageScan(page, { code })
          await page.waitForTimeout(600)
        }
        await check('receive', say('Save delivery', 'Enregistrer la livraison'))
        await cancel()
        await page
          .getByRole('button', { name: say('Send out', 'Sortir'), exact: true })
          .first()
          .click()
        await popup.getByRole('combobox', { name: 'Destination' }).click()
        await page
          .getByRole('option', { name: say('Pharmacy', 'Pharmacie') })
          .click()
        await dispatchPageScan(page, { code: '6201234567049' })
        await page.waitForTimeout(600)
        await check('send', say('Send to pharmacy', 'Envoyer à la pharmacie'))
        await cancel()
        await dispatchPageScan(page, { code: '6201234567001' })
        await expect(popup.getByText('PC-2604')).toBeVisible()
        await check('product', say('Close', 'Fermer'))
        await popup
          .getByRole('tab', { name: say('Movements', 'Mouvements') })
          .click()
        await expect(popup.getByText('Esther Nkem').first()).toBeVisible()
        await check('movements', say('Close', 'Fermer'))
        await page.keyboard.press('Escape')
        await page
          .getByRole('tab', { name: say('Pharmacy requests', 'Demandes') })
          .click()
        await expect(page.getByText('Esther Nkem').first()).toBeVisible()
        await check('requests')
        await page
          .getByRole('tab', { name: say('Deliveries', 'Livraisons') })
          .click()
        await check('deliveries')
        await page.getByText('INV-2026-1894').first().click()
        await check(
          'delivery',
          say('Save correction', 'Enregistrer la correction'),
        )
        await cancel()
        await page
          .getByRole('button', { name: say('Count stock', 'Inventaire') })
          .first()
          .click()
        await page
          .getByLabel(/PC-2604/)
          .first()
          .fill('640')
        await check('count', say('Compare counts', 'Comparer'))
        await page
          .getByRole('button', { name: say('Compare counts', 'Comparer') })
          .click()
        await check('compare', say('Save count', "Enregistrer l'inventaire"))
      } finally {
        await deleteE2eHospital(seed.hosp.code)
      }
    })
  }
})
