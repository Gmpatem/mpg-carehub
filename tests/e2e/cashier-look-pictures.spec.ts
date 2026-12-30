import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  expect,
  test,
  type Browser,
  type Page,
} from './helpers/artifactTest.js'
import {
  addBillItem,
  billAction,
  closeShift,
  fillAdmit,
  newBillForNewPatient,
  openEmergency,
  openNewBill,
  openPaymentAction,
  openQueueBill,
  saveEmergency,
  startWalkInSale,
  takeCash,
  takeDeposit,
} from './helpers/cashierUi.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  type E2eHospitalResult,
  makeE2eAdminClient,
  openNewPatient,
} from './helpers/supabaseE2e.js'

/**
 * Walks through every state of the 40 approved pictures and photographs it at
 * 1600 × 900. The pictures go to docs/review/cashier-look only when asked for:
 * PICTURES=1 pnpm exec playwright test cashier-look-pictures
 */
const DIR = path.resolve(
  process.env.PICTURES
    ? 'docs/review/cashier-look'
    : 'test-results/cashier-look-pictures',
)
mkdirSync(DIR, { recursive: true })

async function picture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(350)
  // Pop-ups and messages have finished moving.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  )
  const wide = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )
  expect(wide, `${name} is wider than the window`).toBeLessThanOrEqual(1)
  await page.screenshot({ path: path.join(DIR, `MPG-CareHub-${name}.png`) })
}

async function hospital(short: string): Promise<E2eHospitalResult> {
  const hosp = await createE2eHospital({
    code: `pic-${short}-${randomUUID().slice(0, 6)}`,
    name: 'Palm Valley Test Hospital',
    shortName: 'Palm Valley Hospital',
    colour: 'teal',
    staffSpecs: [
      ['director1', 'Helen Mbua', 'admin'],
      ['cashier1', 'Grace Ndi', 'cashier'],
      ['cashier2', 'Mercy Abanda', 'cashier'],
      ['treasurer1', 'Esther Nkem', 'treasurer'],
      ['owner1', 'Ruth Eyong', 'admin cashier'],
    ].map(([username, full_name, role]) => ({
      username,
      full_name,
      roles: role.split(' '),
      must_change_password: false,
    })),
  })
  const admin = makeE2eAdminClient()
  const base = {
    clinic_id: hosp.clinicId,
    created_by: hosp.staff[0].staffId,
    seq: 1,
  }
  const services = await admin.from('services').insert(
    (
      [
        ['Consultation', 'consultation', 3000],
        ['Malaria test', 'lab', 1500],
        ['Full blood count', 'lab', 3500],
        ['Wound dressing', 'procedure', null],
        ['Room 1', 'room', 4000],
        ['Room 2', 'room', 5000],
        ['Room 3', 'room', 6000],
        ['Room 4', 'room', null],
      ] as const
    ).map(([name, category, price]) => ({
      ...base,
      id: randomUUID(),
      name,
      category,
      price,
      active: true,
    })),
  )
  if (services.error) throw services.error
  const productId = randomUUID()
  const product = await admin.from('products').insert({
    ...base,
    id: productId,
    name: 'Paracetamol',
    strength: '500 mg',
    form: 'tablet',
    category: 'Medicine',
    smallest_unit_name: 'tablet',
    low_stock_level: 10,
    active: true,
  })
  if (product.error) throw product.error
  const unitId = randomUUID()
  const unit = await admin.from('product_units').insert({
    ...base,
    id: unitId,
    product_id: productId,
    name: 'tablet',
    size: 1,
    selling_price: 100,
    active: true,
  })
  if (unit.error) throw unit.error
  const barcode = await admin.from('product_barcodes').insert({
    ...base,
    id: randomUUID(),
    product_id: productId,
    unit_id: unitId,
    code: '6001234567892',
    active: true,
  })
  if (barcode.error) throw barcode.error
  const seq = await admin
    .from('clinics')
    .update({
      last_seq: 1,
      payment_request_methods: ['mtn_momo', 'orange_money'],
    })
    .eq('id', hosp.clinicId)
  if (seq.error) throw seq.error
  return hosp
}

async function person(
  browser: Browser,
  hosp: E2eHospitalResult,
  username: string,
  computer: string,
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    timezoneId: 'Africa/Douala',
  })
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    window.print = () => {
      const w = window as unknown as { printing?: 'hold' }
      if (w.printing === 'hold') return
      window.setTimeout(() => window.dispatchEvent(new Event('afterprint')), 30)
    }
  })
  await completeBrowserOnboarding(page, {
    code: hosp.code,
    username,
    password: hosp.staff.find((s) => s.username === username)!.password,
    pin: '1234',
    computerName: computer,
  })
  return page
}

const openPage = (page: Page, name: string) =>
  page
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .first()
    .click()

/** Registers a patient with items on a bill that stays unpaid. */
async function bill(
  page: Page,
  name: string,
  items: string[],
  extra: { phone?: string; sex?: 'Female' | 'Male'; age?: string } = {},
): Promise<void> {
  const popup = await newBillForNewPatient(page, { name, ...extra })
  for (const item of items) await addBillItem(popup, item)
  await popup.getByRole('button', { name: /Go to payment|payment/i }).click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
  await expect(page.getByText(name).first()).toBeVisible()
}

/** The paper stays on the page while it is held, to be photographed. */
const setPrinting = (page: Page, how?: 'hold') =>
  page.evaluate((next) => {
    Object.assign(window, { printing: next })
    if (!next) window.dispatchEvent(new Event('afterprint'))
  }, how)

/** A paper as the printer gets it, whole page or receipt. */
async function paper(page: Page, name: string): Promise<void> {
  const sheet = page.locator('.print-only-portal')
  await expect(sheet.locator('> *').first()).toBeAttached()
  await page.emulateMedia({ media: 'print' })
  await page.screenshot({
    path: path.join(DIR, `MPG-CareHub-${name}.png`),
    fullPage: true,
  })
  await page.emulateMedia({ media: 'screen' })
  await setPrinting(page)
}

const closePopup = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

const confirmDiscard = async (page: Page) => {
  await page
    .getByRole('dialog')
    .last()
    .getByRole('button', { name: 'Discard draft' })
    .click()
  await expect(page.getByText('Discard this draft?')).toBeHidden()
  while ((await page.getByRole('dialog').count()) > 0) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
  }
}

const daysAgo = (days: number) => {
  const d = new Date(Date.now() - days * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

test.describe('Every state of the approved cashier pictures', () => {
  test.setTimeout(240_000)

  test('New bill keeps the shape of the picture in every window, also when empty', async ({
    browser,
  }) => {
    const hosp = await hospital('sh')
    try {
      const page = await person(browser, hosp, 'cashier1', 'Cashier 1')
      const popup = await openNewBill(page)
      for (const [width, height, wide, high] of [
        [1695, 1420, 1124, 672],
        [1600, 900, 1124, 672],
        [1366, 650, 1124, 626],
        [1130, 947, 1050, 672],
      ] as const) {
        await page.setViewportSize({ width, height })
        await expect
          .poll(async () => {
            const box = await popup.boundingBox()
            return [Math.round(box!.width), Math.round(box!.height)]
          })
          .toEqual([wide, high])
      }
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Cashier', async ({ browser }) => {
    const hosp = await hospital('ca')
    try {
      const page = await person(browser, hosp, 'cashier1', 'Cashier 1')
      let popup = await openNewBill(page)
      await popup.getByRole('tab', { name: 'New patient' }).click()
      await picture(page, 'Cashier-Bill-Interactions-1-New-Patient')
      await popup.getByRole('tab', { name: 'Walk-in' }).click()
      await picture(page, 'Cashier-Bill-Interactions-2-Walk-In')
      await closePopup(page)

      await bill(page, 'Esther Mpondo', ['Consultation'], {
        phone: '677001122',
        age: '29',
      })
      await bill(page, 'Paul Mbarga', ['Full blood count', 'Malaria test'], {
        sex: 'Male',
        age: '52',
      })
      await bill(page, 'Carole Ndive', ['Consultation', 'Malaria test'], {
        age: '41',
      })
      await bill(
        page,
        'Elena Testa',
        ['Consultation', 'Malaria test', 'Full blood count'],
        { age: '34', phone: '677334455' },
      )
      await picture(page, 'Cashier-Workspace-V7')

      // Payment flow
      await page.getByRole('button', { name: 'Partial payment' }).click()
      await page.getByLabel('Amount to pay now').fill('4000')
      await page.getByLabel('Cash received').fill('5000')
      await picture(page, 'Cashier-Payment-Flow-1-Partial-Cash')
      await page.getByLabel('Cash received').fill('3000')
      await picture(page, 'Cashier-Operational-States-4-Cash-Is-Short')
      await takeCash(page, '5000')
      await picture(page, 'Cashier-Payment-Saved')
      await picture(page, 'Cashier-Payment-Flow-4-Recorded')
      await openQueueBill(page, 'Elena Testa')
      await page.getByRole('radio', { name: 'MTN MoMo' }).click()
      await picture(page, 'Cashier-Payment-Flow-2-Mobile-Money')
      const send = page.getByRole('button', { name: /Send request/ })
      await page.getByRole('textbox', { name: /Phone/ }).fill('677334455')
      await send.click()
      await expect(page.getByText('Waiting for phone approval')).toBeVisible({
        timeout: 15_000,
      })
      await picture(page, 'Cashier-Payment-Flow-3-Awaiting-Confirmation')
      await page.context().setOffline(true)
      await openQueueBill(page, 'Carole Ndive')
      await page.getByRole('radio', { name: 'MTN MoMo' }).click()
      await expect(
        page.getByRole('button', { name: 'Record verified payment' }),
      ).toBeVisible({ timeout: 15_000 })
      await picture(page, 'Cashier-Operational-States-5-Mobile-Unavailable')
      await page.context().setOffline(false)

      // Bill interactions
      await openQueueBill(page, 'Esther Mpondo')
      await takeCash(page, '3000')
      await openQueueBill(page, 'Esther Mpondo')
      const history = page.getByRole('button', { name: /Payment history/ })
      await history.click()
      await picture(page, 'Cashier-Bill-Interactions-6-Payment-History')
      await openPaymentAction(page, 'Refund')
      await picture(page, 'Cashier-Exception-Dialogs-1-Refund')
      await closePopup(page)
      await openPaymentAction(page, 'Correct')
      await picture(page, 'Cashier-Exception-Dialogs-2-Correct')
      await closePopup(page)
      await page.getByLabel('Name, bill or receipt').fill('Elena')
      await expect(
        page.locator('[data-slot="ws-queue"]').getByText('Elena Testa').first(),
      ).toBeVisible()
      await picture(page, 'Cashier-Bill-Interactions-4-Find-Older-Bills')
      await page.getByLabel('Name, bill or receipt').fill('')
      await openQueueBill(page, 'Paul Mbarga')
      await billAction(page, 'Payment taken earlier')
      await picture(page, 'Cashier-Bill-Interactions-5-Payment-Taken-Earlier')
      await closePopup(page)

      // Exception dialogs
      const row = page.getByRole('row').filter({ hasText: 'Malaria test' })
      await row.hover()
      await row.getByRole('button', { name: /Item actions/ }).click()
      await page.getByRole('menuitem', { name: /Cancel/ }).click()
      await picture(page, 'Cashier-Exception-Dialogs-3-Cancel-Item')
      await closePopup(page)
      popup = await openNewBill(page)
      await picture(page, 'Cashier-Operational-States-1-Find-Patient')
      await popup.getByRole('tab', { name: 'New patient' }).click()
      await popup.getByLabel('Full name').fill('Esther Mpondo')
      await popup.getByRole('radio', { name: 'Female', exact: true }).click()
      await popup.getByRole('textbox', { name: 'Age', exact: true }).fill('29')
      await expect(
        popup.getByRole('button', { name: 'Yes, use this patient' }),
      ).toBeVisible({ timeout: 10_000 })
      await page.waitForTimeout(700)
      await picture(page, 'Cashier-Operational-States-2-Possible-Duplicate')
      await popup.getByRole('button', { name: 'Yes, use this patient' }).click()
      await addBillItem(popup, 'Malaria test')
      await picture(page, 'Cashier-New-Bill')
      await popup.getByRole('combobox').fill('Paracetamol')
      await popup.getByRole('option').first().click()
      await expect(page.getByRole('dialog')).toHaveCount(2)
      await picture(page, 'Cashier-Exception-Dialogs-5-Insufficient-Stock')
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(1)
      await closePopup(page)
      await page.keyboard.press('F2')
      await expect(
        page.getByRole('heading', { name: 'Unfinished bill' }),
      ).toBeVisible()
      await picture(page, 'Cashier-Operational-States-3-Unfinished-Bill')
      await page.getByRole('button', { name: 'Discard draft' }).click()
      await expect(page.getByText('Discard this draft?')).toBeVisible()
      await picture(page, 'Cashier-Operational-States-3b-Discard')
      await confirmDiscard(page)

      const emergency = await openEmergency(page)
      await picture(page, 'Cashier-Emergency-Bill')
      await emergency.getByRole('tab', { name: 'Unknown' }).click()
      await addBillItem(emergency, 'Consultation')
      await addBillItem(emergency, 'Wound dressing')
      await saveEmergency(emergency)
      await billAction(page, 'Add patient details')
      await picture(page, 'Cashier-Exception-Dialogs-6-Identify-Patient')
      await closePopup(page)

      await page.getByRole('heading', { name: 'Cashier' }).click()
      await page.keyboard.type('6001234567892', { delay: 3 })
      await page.keyboard.press('Enter')
      await expect(
        page.getByRole('heading', { name: 'Start walk-in sale' }),
      ).toBeVisible()
      await picture(page, 'Cashier-Bill-Interactions-3-Start-Walk-In-Sale')
      await closePopup(page)

      const walkIn = await startWalkInSale(page)
      await walkIn.getByRole('combobox').fill('Paracetamol')
      await walkIn.getByRole('option').first().click()
      const anyway = page.getByRole('button', { name: 'Add anyway' })
      await anyway.click()
      await picture(page, 'Cashier-Bill-Interactions-3b-Walk-In-Sale')

      // Only a director sets a missing price, here one who also works as cashier.
      const boss = await person(browser, hosp, 'owner1', 'Cashier 3')
      await openPage(boss, 'Cashier')
      await openQueueBill(boss, 'Unknown patient')
      await boss
        .getByRole('row')
        .filter({ hasText: 'Wound dressing' })
        .getByRole('button', { name: /Item actions/ })
        .click()
      await boss.getByRole('menuitem', { name: 'Set price' }).click()
      await picture(boss, 'Cashier-Exception-Dialogs-4-Set-Missing-Price')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Patients', async ({ browser }) => {
    const hosp = await hospital('pa')
    try {
      const page = await person(browser, hosp, 'cashier1', 'Cashier 1')
      const other = await person(browser, hosp, 'cashier2', 'Cashier 2')
      await bill(page, 'John Fon', ['Consultation'], {
        sex: 'Male',
        age: '58',
        phone: '677550011',
      })
      const admit = await fillAdmit(page, { room: /Room 2/, bed: 'Bed 1' })
      await admit.getByRole('button', { name: 'Admit', exact: true }).click()
      await expect(admit).toBeHidden({ timeout: 15_000 })
      const emergency = await openEmergency(page)
      await emergency.getByRole('tab', { name: 'Unknown' }).click()
      await addBillItem(emergency, 'Full blood count')
      await saveEmergency(emergency)
      await bill(page, 'Elena Testa', ['Consultation', 'Full blood count'], {
        phone: '677334455',
        age: '34',
      })
      await page.getByRole('button', { name: 'Partial payment' }).click()
      await page.getByLabel('Amount to pay now').fill('4000')
      await takeCash(page, '4000')

      await openPage(page, 'Patients')
      await expect(page.getByText('John Fon').first()).toBeVisible()
      await picture(page, 'Patients-Workspace-V1')
      const search = page.getByPlaceholder('Name, patient number or phone')
      await search.fill('Elena')
      await expect(page.getByText('John Fon')).toHaveCount(0)
      await expect(page.getByText('2,500').first()).toBeVisible()
      await picture(page, 'Patients-Billing-Flow-1-Find-Patient')
      await page.getByText('Elena Testa').first().click()
      await expect(page.getByText('Total outstanding')).toBeVisible()
      await picture(page, 'Patients-Billing-Flow-2-Patient-Record')
      await search.fill('')
      await picture(page, 'Patients-Patient-Record')
      await page.getByRole('tab', { name: 'Payments' }).click()
      await picture(page, 'Patients-Payment-History')
      await page.getByRole('button', { name: 'Edit details' }).click()
      await picture(page, 'Patients-Edit-Patient')
      await closePopup(page)
      await page.getByRole('button', { name: 'Open bill' }).click()
      await expect(
        page.locator('[data-slot="ws-bill"]').getByText('Elena Testa').first(),
      ).toBeVisible()
      await page.getByLabel('Cash received').fill('5000')
      await picture(page, 'Patients-Billing-Flow-3-Continue-In-Cashier')

      await openPage(page, 'Patients')
      await page.getByText('John Fon').first().click()
      await expect(page.getByText(/Admitted · /).first()).toBeVisible()
      await picture(page, 'Patients-Record-States-2-Admitted')
      await page
        .getByRole('row')
        .filter({ hasText: /Unknown/ })
        .first()
        .click()
      await expect(page.getByText('Identity not confirmed')).toBeVisible()
      await picture(page, 'Patients-Record-States-3-Unknown')

      await search.fill('Esther Njang')
      await expect(page.getByRole('button', { name: /Register/ })).toBeVisible()
      await picture(page, 'Patients-Operational-States-1-No-Match')
      await search.fill('')
      const form = await openNewPatient(page)
      await picture(page, 'Patients-New-Patient')
      await form.getByLabel('Full name').fill('Esther Njang')
      await form.getByLabel(/^Phone/).fill('677334455')
      await expect(
        form.getByText('This phone is used by another patient.'),
      ).toBeVisible()
      await picture(page, 'Patients-Operational-States-2-Shared-Phone')
      await form.getByLabel('Full name').fill('Elena Testa')
      await form.getByRole('radio', { name: 'Female' }).click()
      await form.getByLabel('Age', { exact: true }).fill('34')
      await expect(
        form.getByRole('button', { name: 'Use existing patient' }),
      ).toBeVisible({ timeout: 10_000 })
      await picture(page, 'Patients-Duplicate-Patient')
      await form.getByLabel('Full name').fill('Esther Njang')
      await form.getByLabel(/^Phone/).fill('')
      await page.context().setOffline(true)
      await form.getByRole('button', { name: 'Save patient' }).click()
      await expect(form).toBeHidden()
      await expect(page.getByText('No visits yet')).toBeVisible()
      await picture(page, 'Patients-Record-States-1-Newly-Registered')
      await page.getByRole('button', { name: 'Back to patients' }).click()
      await expect(
        page.getByText('Waiting', { exact: true }).first(),
      ).toBeVisible()
      await picture(page, 'Patients-Operational-States-4-Saved-Locally')
      await page.context().setOffline(false)
      await expect(page.getByText('Waiting', { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      })
      // Somebody is working in the list, so new patients wait above it.
      await page.getByRole('row').nth(1).getByRole('button').focus()
      await bill(other, 'Daniel Mbah', ['Consultation'], { sex: 'Male' })
      await bill(other, 'Marie Nkem', ['Consultation'])
      await expect(page.getByText('2 new patients')).toBeVisible({
        timeout: 20_000,
      })
      await picture(page, 'Patients-Record-States-4-New-Records-Arrive')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Admitted', async ({ browser }) => {
    const hosp = await hospital('ad')
    try {
      const page = await person(browser, hosp, 'cashier1', 'Cashier 1')
      await bill(page, 'John Fon', ['Consultation', 'Malaria test'], {
        sex: 'Male',
        age: '58',
      })
      let admit = await fillAdmit(page, {
        room: /Room 2/,
        bed: 'Bed 1',
        date: daysAgo(2),
        time: '10:30',
      })
      await admit.getByRole('button', { name: 'Admit', exact: true }).click()
      await expect(admit).toBeHidden({ timeout: 15_000 })
      await bill(page, 'Grace Ewane', ['Consultation'], { age: '27' })
      admit = await fillAdmit(page, {
        room: /Room 3/,
        bed: 'Bed 1',
        date: daysAgo(1),
        time: '09:00',
      })
      await admit.getByRole('button', { name: 'Admit & take deposit' }).click()
      await expect(page.getByLabel('Deposit amount')).toBeVisible({
        timeout: 15_000,
      })
      await picture(page, 'Admitted-Receive-Deposit')
      await takeDeposit(page, '30000')
      await bill(page, 'Daniel Mbah', ['Consultation', 'Full blood count'], {
        sex: 'Male',
        age: '45',
      })
      await openPage(page, 'Admitted')
      await expect(page.getByText('John Fon').first()).toBeVisible()
      await picture(page, 'Admitted-Workspace-V1')
      await page.getByRole('button', { name: 'Admit patient' }).click()
      await page.getByRole('dialog').getByRole('textbox').first().fill('Daniel')
      await page.getByRole('dialog').getByText('Daniel Mbah').first().click()
      await picture(page, 'Admitted-Admission-Patient-Selection')
      await page
        .getByRole('button', { name: 'Continue to room and bed' })
        .click()
      admit = page.getByRole('dialog')
      await expect(admit.getByLabel('Bed label')).toBeVisible()
      await picture(page, 'Admitted-Operational-States-2-Room-Has-No-Price')
      await admit.getByRole('radio', { name: /Room 2/ }).click()
      await admit.getByLabel('Bed label').fill('Bed 1')
      await expect(admit.getByText(/already used by/)).toBeVisible()
      await picture(page, 'Admitted-Operational-States-1-Bed-In-Use')
      await admit.getByRole('radio', { name: /Room 1/ }).click()
      await admit.getByLabel('Bed label').fill('Bed 4')
      await picture(page, 'Admitted-Admit-Patient')
      await picture(page, 'Admitted-Admission-Flow-1-Admit-Patient')
      await admit.getByRole('button', { name: 'Admit', exact: true }).click()
      await expect(admit).toBeHidden({ timeout: 15_000 })

      await openPage(page, 'Admitted')
      await page.getByText('Daniel Mbah').first().click()
      await expect(
        page.getByText('Charges to date', { exact: true }),
      ).toBeVisible()
      await picture(page, 'Admitted-Admission-Flow-2-Inpatient-Record')
      await page.getByText('John Fon').first().click()
      await expect(page.getByText(/Room 2/).first()).toBeVisible()
      await picture(page, 'Admitted-Inpatient-Record')
      await page.getByText('Day by day', { exact: true }).click()
      await picture(page, 'Admitted-Day-by-Day')

      await page.getByRole('button', { name: 'Change bed' }).click()
      const move = page.getByRole('dialog')
      await move.getByRole('radio', { name: /Room 3/ }).click()
      await move.getByLabel('Bed label').fill('Bed 3')
      await picture(page, 'Admitted-Change-Bed')
      await picture(page, 'Admitted-Timing-and-Balance-States-1-Move-Now')
      await move.getByRole('radio', { name: 'From bed-stay start' }).click()
      await expect(move.getByText('Room charges after')).toBeVisible()
      await picture(page, 'Admitted-Timing-and-Balance-States-2-From-Start')
      await move.getByRole('radio', { name: 'Another time' }).click()
      await picture(page, 'Admitted-Timing-and-Balance-States-3-Earlier-Move')
      await closePopup(page)

      const discharge = page.getByRole('button', {
        name: 'Discharge',
        exact: true,
      })
      await discharge.click()
      const leave = page.getByRole('dialog')
      await expect(leave.getByText('Final bill total')).toBeVisible()
      await picture(page, 'Admitted-Discharge-Patient')
      await picture(page, 'Admitted-Timing-and-Balance-States-4-Unpaid')
      await leave.getByLabel('Departure date').fill(daysAgo(5))
      await expect(leave.getByText(/precedes the current/)).toBeVisible()
      await picture(page, 'Admitted-Operational-States-3-Invalid-Time')
      await closePopup(page)

      await page.getByText('Grace Ewane').first().click()
      await expect(
        page.getByRole('heading', { name: 'Grace Ewane' }),
      ).toBeVisible()
      await discharge.click()
      await expect(leave.getByText('Final bill total')).toBeVisible()
      await picture(page, 'Admitted-Timing-and-Balance-States-6-Credit')
      await closePopup(page)

      await page.getByText('Daniel Mbah').first().click()
      await expect(
        page.getByRole('heading', { name: 'Daniel Mbah' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Receive deposit' }).click()
      await expect(page.getByLabel('Deposit amount')).toBeVisible()
      await page.getByLabel('Deposit amount').fill('10500')
      await page.getByLabel('Cash received').fill('20000')
      await picture(page, 'Admitted-Admission-Flow-3-Receive-Deposit')
      await takeCash(page, '20000')
      await openPage(page, 'Admitted')
      await page.getByText('Daniel Mbah').first().click()
      await expect(
        page.getByRole('heading', { name: 'Daniel Mbah' }),
      ).toBeVisible()
      await page.context().setOffline(true)
      await discharge.click()
      await expect(leave.getByText('This computer is offline')).toBeVisible({
        timeout: 15_000,
      })
      await picture(page, 'Admitted-Operational-States-5-Offline-Discharge')
      await picture(page, 'Admitted-Timing-and-Balance-States-5-Fully-Paid')
      await page.context().setOffline(false)
      await expect(leave.getByText('This computer is offline')).toHaveCount(0, {
        timeout: 15_000,
      })
      await picture(page, 'Admitted-Admission-Flow-4-Discharge')
      await leave.getByRole('button', { name: 'Discharge & print' }).click()
      await expect(leave).toBeHidden({ timeout: 15_000 })

      await page.getByText('All admitted').click()
      await page.getByText('John Fon').first().click()
      await expect(
        page.getByRole('heading', { name: 'John Fon' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Open bill' }).click()
      const search = page.getByRole('combobox', { name: /Add service/ })
      await search.fill('Paracetamol')
      await page.getByRole('option').first().click()
      await page.getByRole('button', { name: 'Add anyway' }).click()
      await expect(
        page.getByRole('cell', { name: /Paracetamol/ }),
      ).toBeVisible()
      await billAction(page, 'Discharge')
      await expect(
        leave.getByText('Drugs on the bill that were not given'),
      ).toBeVisible({ timeout: 15_000 })
      await picture(page, 'Admitted-Operational-States-4-Drugs-Not-Given')
      await leave.getByRole('button', { name: 'Discharge & print' }).click()
      await expect(leave).toBeHidden({ timeout: 15_000 })
      await openPage(page, 'Admitted')
      await page.getByText('Discharged today').first().click()
      await expect(page.getByText('John Fon').first()).toBeVisible()
      await picture(page, 'Admitted-Discharged-Today')
      await page.getByText('John Fon').first().click()
      await expect(page.getByText('Final balance').first()).toBeVisible()
      await picture(page, 'Admitted-Operational-States-6-With-Balance')
      await page.getByRole('button', { name: 'Undo discharge' }).click()
      await picture(page, 'Admitted-Undo-Discharge')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('Close shift', async ({ browser }) => {
    const hosp = await hospital('cs')
    try {
      const page = await person(browser, hosp, 'cashier1', 'Cashier 1')
      const office = await person(browser, hosp, 'treasurer1', 'Office')
      await openPage(page, 'Close shift')
      await picture(page, 'Close-Shift-Operational-States-4-Nothing-To-Close')
      await openPage(page, 'Cashier')
      await bill(page, 'Elena Testa', ['Consultation', 'Full blood count'])
      await takeCash(page, '10000')
      await bill(page, 'Paul Mbarga', ['Consultation'], { sex: 'Male' })
      await page.getByRole('radio', { name: 'Orange Money' }).click()
      await page
        .getByRole('button', { name: 'Already paid? Record reference' })
        .click()
      await page
        .getByRole('textbox', { name: 'Transaction reference' })
        .fill('OM-778120')
      await page
        .getByRole('button', { name: 'Record verified payment' })
        .click()
      await expect(page.getByText('Payment saved')).toBeVisible()

      const second = await person(browser, hosp, 'cashier1', 'Cashier 2')
      await bill(second, 'Daniel Mbah', ['Malaria test'], { sex: 'Male' })
      await takeCash(second, '1500')

      const draft = await newBillForNewPatient(page, { name: 'Carole Ndive' })
      await addBillItem(draft, 'Malaria test')
      await closePopup(page)
      await openPage(page, 'Close shift')
      await expect(page.getByLabel('Actual cash counted')).toBeVisible()
      await picture(page, 'Close-Shift-Workspace-V1')
      await picture(page, 'Close-Shift-Operational-States-1-Not-Counted')
      await expect(page.getByText(/draft bill/)).toBeVisible()
      await picture(page, 'Close-Shift-Operational-States-2-Open-Bills')
      await expect(page.getByText(/Open payments on Cashier 2/)).toBeVisible({
        timeout: 20_000,
      })
      await picture(page, 'Close-Shift-Operational-States-3-Other-Computer')
      await page.getByLabel('Actual cash counted').fill('6000')
      await expect(page.getByText('Cash shortage')).toBeVisible()
      await picture(page, 'Close-Shift-Cash-Discrepancy')
      await page.getByLabel('Actual cash counted').fill('6500')
      await expect(page.getByText('Cash matches')).toBeVisible()
      await picture(page, 'Close-Shift-Handover-Flow-1-Reconcile')
      await setPrinting(page, 'hold')
      await closeShift(page, '6500')
      await paper(page, 'Close-Shift-Print-Records-1-Shift-Report')
      await picture(page, 'Close-Shift-Handover-Initiated')
      await picture(page, 'Close-Shift-Handover-Flow-2-Closed')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Done|Close|Back/ })
        .last()
        .click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await openPage(page, 'Close shift')
      await expect(page.getByText('Awaiting handover').first()).toBeVisible()
      await picture(page, 'Close-Shift-Awaiting-Handover')

      await office.getByRole('link', { name: 'To receive' }).first().click()
      await office
        .getByRole('button', { name: /Receive cash/ })
        .first()
        .click()
      const receive = office.getByRole('dialog')
      await receive.getByLabel('Cash actually received').fill('6500')
      await picture(office, 'Close-Shift-Receiver-Interaction-1-Exact')
      await picture(office, 'Close-Shift-Handover-Flow-3-Confirm-Received')
      await receive.getByLabel('Cash actually received').fill('6000')
      await receive.getByLabel(/^Reason/).fill('500 XAF missing')
      await picture(office, 'Close-Shift-Receiver-Interaction-2-Difference')
      await receive
        .getByRole('button', { name: 'Confirm cash received' })
        .click()
      await expect(
        office.getByRole('heading', { name: 'Receipt recorded' }),
      ).toBeVisible()
      await picture(office, 'Close-Shift-Receiver-Interaction-3-Recorded')
      await setPrinting(office, 'hold')
      await office.getByRole('button', { name: 'Print receipt' }).click()
      await paper(office, 'Close-Shift-Print-Records-2-Handover-Receipt')

      await expect(page.getByText('Esther Nkem').first()).toBeVisible({
        timeout: 20_000,
      })
      await picture(page, 'Close-Shift-Handover-Received')
      await picture(page, 'Close-Shift-Handover-Flow-4-Complete')
      await page
        .getByRole('row')
        .filter({ hasText: /Cashier 1/ })
        .first()
        .click()
      await expect(
        page.getByRole('heading', { name: 'Shift record' }),
      ).toBeVisible()
      await picture(page, 'Close-Shift-Shift-Record')
      await closePopup(page)

      // Mobile money only, then closed without a connection.
      await openPage(page, 'Cashier')
      await expect(page.getByText('Not finished').first()).toBeVisible()
      await page.keyboard.press('F2')
      await page.getByRole('button', { name: 'Discard draft' }).click()
      await confirmDiscard(page)
      await bill(page, 'Marie Nkem', ['Malaria test'])
      await page.getByRole('radio', { name: 'Orange Money' }).click()
      await page
        .getByRole('button', { name: 'Already paid? Record reference' })
        .click()
      await page
        .getByRole('textbox', { name: 'Transaction reference' })
        .fill('OM-778121')
      await page
        .getByRole('button', { name: 'Record verified payment' })
        .click()
      await expect(page.getByText('Payment saved')).toBeVisible()
      await openPage(page, 'Close shift')
      await page.getByLabel('Actual cash counted').fill('0')
      await expect(page.getByText('No cash to hand over')).toBeVisible()
      await picture(page, 'Close-Shift-Operational-States-5-Mobile-Money-Only')
      await openPage(page, 'Cashier')
      await bill(page, 'Peter Che', ['Consultation'], { sex: 'Male' })
      await takeCash(page, '3000')
      await page.context().setOffline(true)
      await openPage(page, 'Close shift')
      await closeShift(page, '3000')
      await expect(
        page.getByRole('dialog').getByText('Shift saved locally'),
      ).toBeVisible()
      await picture(page, 'Close-Shift-Operational-States-6-Saved-Offline')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })
})
