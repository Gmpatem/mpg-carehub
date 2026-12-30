import { expect, type Locator, type Page } from '@playwright/test'

/** The steps every cashier test takes on the new pages, in one place. */

export const newBillPopup = (page: Page): Locator =>
  page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'New bill' }) })

export const itemSearchIn = (scope: Page | Locator): Locator =>
  scope.getByRole('combobox', {
    name: /Add service or drug|Add service or scan/i,
  })

export async function openNewBill(page: Page): Promise<Locator> {
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
  await page.keyboard.press('F2')
  const popup = newBillPopup(page)
  await expect(popup).toBeVisible()
  return popup
}

/** New bill, New patient, fields filled, not sent yet. */
export async function fillNewPatientOnNewBill(
  page: Page,
  params: {
    name: string
    sex?: 'Female' | 'Male'
    age?: string
    phone?: string
  },
): Promise<Locator> {
  const popup = await openNewBill(page)
  await popup.getByRole('tab', { name: 'New patient' }).click()
  await popup.getByLabel('Full name').fill(params.name)
  if (params.phone) await popup.getByLabel(/Phone/).fill(params.phone)
  await popup
    .getByRole('radio', { name: params.sex ?? 'Female', exact: true })
    .click()
  await popup
    .getByRole('textbox', { name: 'Age', exact: true })
    .fill(params.age ?? '30')
  return popup
}

/** Registers a patient on New bill; the pop-up stays open for the items. */
export async function newBillForNewPatient(
  page: Page,
  params: {
    name: string
    sex?: 'Female' | 'Male'
    age?: string
    phone?: string
  },
): Promise<Locator> {
  const popup = await fillNewPatientOnNewBill(page, params)
  await popup.getByRole('button', { name: 'Use patient' }).click()
  await expect(
    popup.getByRole('button', { name: 'Change patient' }),
  ).toBeVisible({ timeout: 15_000 })
  await expect(popup.getByText(params.name).first()).toBeVisible()
  return popup
}

export async function addBillItem(
  scope: Page | Locator,
  name: string,
): Promise<void> {
  await itemSearchIn(scope).fill(name)
  await scope
    .getByRole('option', { name: new RegExp(name, 'i') })
    .first()
    .click()
}

/** F4 on New bill: the pop-up closes and the money field waits for the cash. */
export async function goToPayment(page: Page): Promise<void> {
  await page.keyboard.press('F4')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByLabel('Cash received')).toBeFocused()
}

/** Cash for the whole amount due. Returns when the payment is saved. */
export async function takeCash(page: Page, given: string): Promise<void> {
  await page.getByLabel('Cash received').fill(given)
  await page
    .getByRole('button', {
      name: /Take payment & print|Record deposit & print/,
    })
    .click()
  await expect(page.getByText('Payment saved')).toBeVisible({
    timeout: 10_000,
  })
}

/** Only a part of the amount due. */
export async function takePartialCash(
  page: Page,
  amount: string,
  given = amount,
): Promise<void> {
  await page.getByRole('button', { name: 'Partial payment' }).click()
  await page.getByLabel('Amount to pay now').fill(amount)
  await takeCash(page, given)
}

/** Opens a bill from the queue; Recent also holds what is paid. */
export async function openQueueBill(
  page: Page,
  name: string | RegExp,
  tab: 'To pay' | 'Recent' = 'Recent',
): Promise<void> {
  await page.getByRole('link', { name: 'Cashier' }).click()
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
  await page.getByLabel('Name, bill or receipt').fill('')
  await page.getByRole('tab', { name: new RegExp(tab) }).click()
  const queue = page.locator('[data-slot="ws-queue"]')
  await queue.getByRole('button').filter({ hasText: name }).first().click()
  await expect(
    page
      .locator('[data-slot="ws-bill"]')
      .getByRole('heading', { name })
      .first(),
  ).toBeVisible({ timeout: 15_000 })
}

/** Refund or Correct beside a payment of the open bill. */
export async function openPaymentAction(
  page: Page,
  action: 'Refund' | 'Correct' | 'Print',
): Promise<void> {
  const history = page.getByRole('button', { name: /Payment history/ })
  if ((await history.getAttribute('aria-expanded')) !== 'true') {
    await history.click()
  }
  await page.getByRole('button', { name: action, exact: true }).first().click()
}

export async function refundPayment(
  page: Page,
  amount: string,
  reason: string,
): Promise<void> {
  await openPaymentAction(page, 'Refund')
  await page.getByLabel('Amount to refund').fill(amount)
  await page.getByLabel('Reason').fill(reason)
  await page.getByRole('button', { name: 'Confirm refund' }).click()
}

/** Walk-in chosen on New bill; only products can be added there. */
export async function startWalkInSale(page: Page): Promise<Locator> {
  const popup = await openNewBill(page)
  await popup.getByRole('tab', { name: 'Walk-in' }).click()
  await expect(popup.getByText('Walk-in sale')).toBeVisible()
  return popup
}

export async function openEmergency(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Emergency', exact: true }).click()
  const popup = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Emergency bill' }) })
  await expect(popup).toBeVisible()
  return popup
}

export async function saveEmergency(popup: Locator): Promise<void> {
  await popup.getByRole('button', { name: /Save emergency/ }).click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
}

/** Puts an unknown patient's bill on somebody who is registered. */
export async function linkBillToPatient(
  page: Page,
  name: string,
): Promise<void> {
  await page.getByRole('button', { name: 'More bill actions' }).click()
  await page.getByRole('menuitem', { name: 'Add patient details' }).click()
  const popup = page.getByRole('dialog')
  await popup.getByPlaceholder(/Search name, patient number/i).fill(name)
  await popup.getByRole('button').filter({ hasText: name }).first().click()
  await popup.getByRole('button', { name: 'Link patient' }).click()
  await expect(popup).toBeHidden({ timeout: 10_000 })
  await expect(page.getByRole('heading', { name })).toBeVisible()
}

/** Count and close on Close shift; leaves the pop-up "Shift closed" open. */
export async function closeShift(page: Page, counted: string): Promise<void> {
  await page.getByLabel('Actual cash counted').fill(counted)
  await page.getByRole('button', { name: /^Close shift &/ }).click()
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Shift closed' }),
  ).toBeVisible({ timeout: 10_000 })
}

/** An action behind the three dots of the open bill. */
export async function billAction(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'More bill actions' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

/** Fills Admit patient for the open bill; the caller presses its button. */
export async function fillAdmit(
  page: Page,
  params: { room: RegExp; bed: string; date?: string; time?: string },
): Promise<Locator> {
  await billAction(page, 'Admit')
  const popup = page.getByRole('dialog')
  await expect(
    popup.getByRole('heading', { name: 'Admit patient' }),
  ).toBeVisible({ timeout: 15_000 })
  await popup.getByRole('radio', { name: params.room }).click()
  await popup.getByLabel('Bed label').fill(params.bed)
  if (params.date) await popup.getByLabel('Admitted on').fill(params.date)
  if (params.time) {
    await popup.getByLabel('Time', { exact: true }).fill(params.time)
  }
  return popup
}

/** Admit & take deposit was pressed: the deposit goes in with its cash. */
export async function takeDeposit(page: Page, amount: string): Promise<void> {
  const field = page.getByLabel('Deposit amount')
  await expect(field).toBeVisible({ timeout: 15_000 })
  await field.click()
  await page.keyboard.type(amount, { delay: 65 })
  await takeCash(page, amount)
}

/** Discharge patient, from the open bill or the admitted record. */
export async function dischargePatient(
  page: Page,
  name: string,
): Promise<void> {
  const onRecord = page.getByRole('button', { name: 'Discharge', exact: true })
  if (await onRecord.isVisible()) await onRecord.click()
  else await billAction(page, 'Discharge')
  const popup = page.getByRole('dialog')
  await expect(
    popup.getByRole('heading', { name: 'Discharge patient' }),
  ).toBeVisible({ timeout: 15_000 })
  await expect(popup.getByText(new RegExp(name)).first()).toBeVisible()
  await popup.getByRole('button', { name: 'Discharge & print' }).click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
}

/** Physical-paper fixtures opt in; ordinary computers retain automatic PDFs.
 * Cashiers cannot administer computers. Set only this local technical preference,
 * then revisit the cashier so its live query opens with the configured output.
 * The authorized Settings UI is covered separately by cashier-receipts.spec.ts.
 */
export async function configureReceiptPrinter(
  page: Page,
  code: string,
): Promise<void> {
  await page.evaluate(async (hospitalCode) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(`mpg-carehub-${hospitalCode}`)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('device_settings', 'readwrite')
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
        const store = tx.objectStore('device_settings')
        const computer = store.get('computer')
        computer.onsuccess = () => {
          if (!computer.result?.value) {
            tx.abort()
            return
          }
          store.put({
            ...computer.result,
            value: { ...computer.result.value, receipt_output: 'printer' },
          })
        }
      }
    })
  }, code)
  await page.getByRole('link', { name: 'Patients', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Patients', exact: true }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'Cashier', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Cashier', exact: true }),
  ).toBeVisible()
}
