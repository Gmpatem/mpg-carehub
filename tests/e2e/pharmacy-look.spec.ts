import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  expect,
  test,
  type Browser,
  type Page,
} from './helpers/artifactTest.js'
import { takeCash } from './helpers/cashierUi.js'
import { seedPharmacyHospital } from './helpers/pharmacySeed.js'
import {
  chooseLanguage,
  completeBrowserOnboarding,
  deleteE2eHospital,
  dispatchPageScan,
  makeE2eAdminClient,
  type E2eHospitalResult,
} from './helpers/supabaseE2e.js'

const DIR = path.resolve('test-results/pharmacy-look')
mkdirSync(DIR, { recursive: true })

const admin = makeE2eAdminClient()

async function person(
  browser: Browser,
  hosp: E2eHospitalResult,
  username: string,
  height = 900,
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1600, height },
    timezoneId: 'Africa/Douala',
  })
  const page = await ctx.newPage()
  await completeBrowserOnboarding(page, {
    code: hosp.code,
    username,
    password: hosp.staff.find((s) => s.username === username)!.password,
    pin: '1234',
    computerName: `Computer of ${username}`,
  })
  return page
}

const openRow = async (page: Page, name: string) => {
  await page.getByRole('option').filter({ hasText: name }).first().click()
  await expect(page.getByRole('heading', { name }).first()).toBeVisible()
}

const addDrug = async (page: Page, name: string, count: string) => {
  const popup = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Add drugs' }).click()
  await popup.getByRole('button', { name: `Add ${name}` }).click()
  await popup.getByRole('textbox', { name: `${name}, quantity` }).fill(count)
  await popup.getByRole('button', { name: /^Add to/ }).click()
  await expect(popup).toBeHidden()
}

const inPharmacy = (productId: string) => async () => {
  const { data } = await admin
    .from('stock_levels')
    .select('quantity')
    .eq('product_id', productId)
    .eq('location', 'pharmacy')
    .single()
  return data?.quantity as number | undefined
}
const SERVER = { timeout: 25_000 }

test.describe('Pharmacy workspace', () => {
  test.setTimeout(180_000)

  test('gives out, takes back, waits for payment and confirms a delivery', async ({
    browser,
  }) => {
    const { hosp, productId, visits } = await seedPharmacyHospital('give')
    try {
      const page = await person(browser, hosp, 'pharmacist1')
      await openRow(page, 'Marie Tchoumi')

      // Fewer than asked: the rest stays on the list.
      await page
        .getByRole('textbox', { name: 'Paracetamol 500 mg: Give now' })
        .fill('4')
      await page.getByRole('button', { name: /^Dispense/ }).click()
      await expect(page.getByText(/still to give/)).toBeVisible()
      await expect.poll(inPharmacy(productId('Paracetamol')), SERVER).toBe(89)
      await expect(
        page.getByRole('textbox', { name: 'Paracetamol 500 mg: Give now' }),
      ).toHaveValue('6')

      // One capsule comes back and can be used again.
      await page
        .getByRole('row')
        .filter({ hasText: 'Amoxicillin' })
        .getByRole('button', { name: 'Take back' })
        .click()
      const popup = page.getByRole('dialog')
      await popup.getByLabel('Reason').fill('Treatment stopped')
      await popup
        .getByRole('tab', { name: 'Yes' })
        .or(popup.getByRole('radio', { name: 'Yes' }))
        .click()
      const before = await inPharmacy(productId('Amoxicillin'))()
      await popup.getByRole('button', { name: /^Take back/ }).click()
      await expect(popup).toBeHidden()
      await expect
        .poll(inPharmacy(productId('Amoxicillin')), SERVER)
        .toBeGreaterThan(before!)

      // Somebody who only buys pays first.
      await openRow(page, 'Walk-in')
      await expect(
        page.getByRole('button', { name: /^Dispense/ }),
      ).toBeDisabled()

      // An admitted patient gets drugs now; they go on the bill by themselves.
      await openRow(page, 'Daniel Meka')
      await addDrug(page, 'Syringe 5 ml', '3')
      await expect(page.getByText('Not saved yet')).toBeVisible()
      await page.getByRole('button', { name: 'Save and give out' }).click()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('bill_items')
            .select('quantity, amount')
            .eq('visit_id', visits.daniel)
            .eq('product_id', productId('Syringe 5 ml'))
          return data
        }, SERVER)
        .toEqual([{ quantity: 3, amount: 1500 }])
      await expect.poll(inPharmacy(productId('Syringe 5 ml')), SERVER).toBe(83)

      // One syringe less arrived than was sent. Sending had counted all 50.
      await page.getByRole('tab', { name: /From the store/ }).click()
      await page.getByLabel(/Syringe 5 ml.*Arrived/).fill('49')
      await page.getByLabel(/Note/).fill('One was missing')
      await page
        .getByRole('button', { name: /arrived|Confirm/i })
        .last()
        .click()
      await expect.poll(inPharmacy(productId('Syringe 5 ml')), SERVER).toBe(82)

      // A request reaches the store.
      await page.getByRole('button', { name: 'Ask the store' }).click()
      await page
        .getByRole('row')
        .filter({ hasText: 'Cotton wool' })
        .getByRole('textbox')
        .fill('20')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('stock_requests')
            .select('id')
            .eq('clinic_id', hosp.clinicId)
          return data?.length
        }, SERVER)
        .toBe(2)
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('holds unpaid drugs back when the hospital asks for it, never from an emergency', async ({
    browser,
  }) => {
    const { hosp } = await seedPharmacyHospital('block')
    try {
      const { error } = await admin
        .from('clinics')
        .update({ unpaid_dispensing: 'block' })
        .eq('id', hosp.clinicId)
      expect(error).toBeNull()
      const page = await person(browser, hosp, 'pharmacist1')
      await openRow(page, 'Olivia Nsame')
      await expect(
        page.getByRole('button', { name: /^Dispense/ }),
      ).toBeDisabled()
      await expect(
        page.getByText(/blocks dispensing unpaid outpatient bills/),
      ).toBeVisible()
      await openRow(page, 'Unknown patient')
      await expect(
        page.getByRole('button', { name: /^Dispense|^Save and give/ }),
      ).toBeEnabled()
      await page.getByRole('button', { name: /^Dispense|^Save and/ }).click()
      await expect(
        page.getByText('Everything is given out.').first(),
      ).toBeVisible()
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('New list: a new patient, a payment with F4, and an admitted patient', async ({
    browser,
  }) => {
    const { hosp } = await seedPharmacyHospital('list')
    try {
      const page = await person(browser, hosp, 'both1')
      await page.getByRole('link', { name: /Pharmacy/ }).click()
      await expect(page.getByRole('button', { name: /New list/ })).toBeVisible()

      // A new patient, sent to the cashier.
      await page.keyboard.press('F2')
      await page.getByRole('button', { name: 'Add Cotton wool' }).click()
      await page.getByRole('tab', { name: 'New patient' }).click()
      await page.getByLabel('Full name').fill('Clara Besong')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByLabel('Age', { exact: true }).fill('41')
      await page.getByRole('button', { name: 'Use patient' }).click()
      await expect(page.getByText('Clara Besong')).toBeVisible()
      await page.getByRole('button', { name: 'Send to cashier' }).click()
      await expect(page.getByText(/Sent to the cashier/)).toBeVisible()
      await expect(
        page.getByRole('option').filter({ hasText: 'Clara Besong' }),
      ).toBeVisible()

      // Somebody who also is a cashier takes the money at once.
      await page.keyboard.press('F2')
      await page.getByRole('button', { name: 'Add Cotton wool' }).click()
      await page.getByRole('tab', { name: 'Walk-in' }).click()
      await page.getByLabel(/Buyer's name/).fill('Pauline')
      await page.keyboard.press('F4')
      await takeCash(page, '2000')

      // An admitted patient does not wait for the cashier.
      await page.getByRole('link', { name: /Pharmacy/ }).click()
      await expect(
        page.getByRole('button', { name: 'Ask the store' }),
      ).toBeVisible()
      await page.keyboard.press('F2')
      await page.getByRole('button', { name: 'Add Syringe 5 ml' }).click()
      await page.getByPlaceholder(/patient number/).fill('Daniel')
      await page.getByRole('button', { name: /Daniel Meka/ }).click()
      await page.getByRole('button', { name: 'Open in Dispense' }).click()
      await expect(page.getByText('Not saved yet')).toBeVisible()
      await expect(
        page.getByRole('textbox', { name: 'Syringe 5 ml: Give now' }),
      ).toHaveValue('1')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('fits every window in both languages', async ({ browser }) => {
    const { hosp, visits } = await seedPharmacyHospital('fit')
    try {
      const page = await person(browser, hosp, 'pharmacist1')
      await openRow(page, 'Marie Tchoumi')
      const go = async (where: string) => {
        await page.evaluate((to) => {
          history.pushState({}, '', to)
          dispatchEvent(new PopStateEvent('popstate', { state: {} }))
        }, `/h/${hosp.code}/${where}`)
        await page.waitForTimeout(500)
      }
      const problems: string[] = []
      const look = async (name: string) => {
        await page.waitForTimeout(250)
        const wide = await page.evaluate(() => {
          const out: string[] = []
          const root = document.documentElement
          if (root.scrollWidth > root.clientWidth + 1) out.push('page')
          for (const el of document.querySelectorAll('*')) {
            const { overflowX } = getComputedStyle(el)
            if (
              (overflowX === 'auto' || overflowX === 'scroll') &&
              el.clientWidth > 0 &&
              el.scrollWidth > el.clientWidth + 1
            ) {
              out.push(
                `${el.tagName}.${el.className} +${el.scrollWidth - el.clientWidth}`,
              )
            }
          }
          return out
        })
        if (wide.length) problems.push(`${name}: ${wide.join(' | ')}`)
        await page.screenshot({ path: path.join(DIR, `${name}.png`) })
      }
      for (const lang of ['en', 'fr'] as const) {
        if (lang === 'fr') {
          await page.setViewportSize({ width: 1600, height: 900 })
          await chooseLanguage(page, 'Français')
        }
        for (const [width, height] of [
          [1366, 650],
          [1280, 720],
          [1024, 700],
          [390, 844],
        ] as const) {
          await page.setViewportSize({ width, height })
          const at = `${lang}-${width}`
          await go('pharmacy')
          await look(`${at}-list`)
          await go(`pharmacy/dispense/${visits.marie}`)
          await look(`${at}-dispense`)
          await page
            .getByRole('button', { name: /^(Add drugs|Ajouter des)/ })
            .click()
          const popup = page.getByRole('dialog')
          await popup.getByRole('button', { name: /Cotton wool/ }).click()
          await look(`${at}-add-drugs`)
          await popup
            .getByRole('button', { name: /^(Cancel|Fermer)$/ })
            .last()
            .click()
          await go('pharmacy/new')
          await look(`${at}-new-list`)
          await go('pharmacy/ask-store')
          await look(`${at}-ask-store`)
          await go('close-day')
          await look(`${at}-close-shift`)
        }
      }
      expect(problems).toEqual([])
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('cashier and pharmacist in one person close both parts', async ({
    browser,
  }) => {
    const { hosp } = await seedPharmacyHospital('both')
    try {
      const page = await person(browser, hosp, 'both1')
      await page.getByRole('link', { name: /Pharmacy/ }).click()
      await openRow(page, 'Marie Tchoumi')
      await dispatchPageScan(page, { code: '6001234567892' })
      await page.getByRole('button', { name: /^Dispense/ }).click()
      const ask = page.getByRole('dialog')
      await expect(ask.getByText(/Check the box yourself/)).toBeVisible()
      await ask.getByRole('button').last().click()
      // Done with this patient: the next one opens.
      await expect(
        page.getByRole('option').filter({ hasText: 'Marie Tchoumi' }),
      ).toHaveCount(0)
      await page.getByRole('link', { name: /Close shift/ }).click()
      await expect(page.getByText('Count cash')).toBeVisible()
      await expect(page.getByLabel('Handover note (optional)')).toBeVisible()
      await page.screenshot({
        path: path.join(DIR, 'both-close-shift.png'),
        fullPage: true,
      })
      await page.getByLabel('Handover note (optional)').fill('Fridge is warm')
      await page
        .getByRole('button', { name: 'Close shift & hand over' })
        .click()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('pharmacy_shifts')
            .select('note')
            .eq('clinic_id', hosp.clinicId)
          return data
        }, SERVER)
        .toEqual([{ note: 'Fridge is warm' }])
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })
})
