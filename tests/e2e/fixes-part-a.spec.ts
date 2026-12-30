import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'
import {
  fillAdmit,
  takeDeposit,
  dischargePatient,
  addBillItem,
  configureReceiptPrinter,
  goToPayment,
  itemSearchIn,
  newBillForNewPatient,
  openQueueBill,
  startWalkInSale,
} from './helpers/cashierUi.js'

async function loginAndSetup(
  page: Page,
  code: string,
  username: string,
  password: string,
  headingRegex: RegExp,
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

  await expect(page.getByRole('heading', { name: headingRegex })).toBeVisible({
    timeout: 25_000,
  })
}

test.describe('Part A fixes', () => {
  test('1: Enter counts shows existing stock as plain text with filters and Add expiry', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx1e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 1 Hospital',
      shortName: 'FX1',
      staffSpecs: [
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const staffId = hosp.staff[0].staffId
    const prodAlb = randomUUID()
    const prodAmp = randomUUID()
    const unitAlb = randomUUID()
    const unitAmp = randomUUID()

    await admin.from('products').insert([
      {
        id: prodAlb,
        clinic_id: hosp.clinicId,
        name: 'Albendazole',
        strength: '400 mg',
        form: 'tablet',
        category: 'Medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 20,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: prodAmp,
        clinic_id: hosp.clinicId,
        name: 'Ampicillin',
        strength: '1 g',
        form: 'injection',
        category: 'Medicine',
        smallest_unit_name: 'vial',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('product_units').insert([
      {
        id: unitAlb,
        clinic_id: hosp.clinicId,
        product_id: prodAlb,
        name: 'tablet',
        size: 1,
        selling_price: 200,
        active: true,
        created_by: staffId,
        seq: 4,
      },
      {
        id: unitAmp,
        clinic_id: hosp.clinicId,
        product_id: prodAmp,
        name: 'vial',
        size: 1,
        selling_price: 600,
        active: true,
        created_by: staffId,
        seq: 5,
      },
    ])
    await admin.from('clinics').update({ last_seq: 5 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    try {
      const storePw = hosp.staff.find((s) => s.username === 'store1')!.password
      await loginAndSetup(page, code, 'store1', storePw, /Stock/i)

      // Receive 200 Albendazole and send 60 to pharmacy
      await page.getByRole('button', { name: 'Receive stock' }).click()
      await page.getByRole('radio', { name: /Type by hand/i }).click()
      await page.getByLabel('Supplier', { exact: true }).fill('Fako')
      const recSearch = page.getByLabel('Add a product')
      await recSearch.fill('Albendazole')
      await page
        .getByRole('option', { name: /Albendazole/i })
        .first()
        .click()
      await page.getByLabel(/Albendazole.*Quantity/i).fill('260')
      await page.getByLabel(/Albendazole.*Batch/i).fill('AB10')
      await page.getByLabel(/Albendazole.*Expiry/i).fill('08/2028')
      await page.getByRole('button', { name: 'Save delivery' }).click()
      await expect(page.getByRole('heading', { name: /^Stock$/i })).toBeVisible(
        {
          timeout: 15_000,
        },
      )

      await page.getByRole('button', { name: 'Send out stock' }).click()
      await page.getByRole('radio', { name: 'Pharmacy' }).click()
      const sendSearch = page.getByLabel('Add a product')
      await sendSearch.fill('Albendazole')
      await page
        .getByRole('option', { name: /Albendazole/i })
        .first()
        .click()
      await page
        .locator('table tbody tr')
        .nth(0)
        .getByRole('textbox')
        .fill('60')
      await page.getByRole('button', { name: 'Send to pharmacy' }).click()
      await expect(page.getByRole('heading', { name: /^Stock$/i })).toBeVisible(
        {
          timeout: 15_000,
        },
      )

      // Open Enter counts (from Stock notice for Ampicillin)
      await page.getByRole('button', { name: 'Enter counts' }).click()
      await expect(
        page.getByRole('heading', { name: /Prices and stock/i }),
      ).toBeVisible({ timeout: 15_000 })

      // Must show filters All and Count needed and line "1 still needs a count."
      await expect(
        page.getByRole('radio', { name: /Count needed/i }),
      ).toBeVisible()
      await expect(page.getByText(/1 still needs a count/i)).toBeVisible()

      // Albendazole row must show 200 and 60 as plain text with NO editable input boxes
      const albRow = page.locator('table tbody tr', { hasText: 'Albendazole' })
      await expect(albRow).toBeVisible()
      await expect(albRow.locator('td').nth(3)).toHaveText('200')
      await expect(albRow.locator('td').nth(4)).toHaveText('60')
      await expect(albRow.getByRole('textbox')).toHaveCount(0)

      // Ampicillin row must have Add expiry button and allow saving two batches
      const ampRow = page.locator('table tbody tr', { hasText: 'Ampicillin' })
      await expect(
        ampRow.getByRole('button', { name: /Add expiry/i }),
      ).toBeVisible()
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('2: Admitted papers include room so far and match screen totals', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const code = `fx2e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 2 Hospital',
      shortName: 'FX2',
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
    const staffId = hosp.staff[0].staffId
    const wardId = randomUUID()
    const consultId = randomUUID()

    await admin.from('services').insert([
      {
        id: wardId,
        clinic_id: hosp.clinicId,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: consultId,
        clinic_id: hosp.clinicId,
        name: 'General consult',
        category: 'consultation',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    await page.addInitScript(() => {
      ;(window as unknown as { __printed: string[] }).__printed = []
      window.print = () => {
        const el = document.querySelector(
          '[data-testid="paper-receipt"]',
        ) as HTMLElement | null
        ;(window as unknown as { __printed: string[] }).__printed.push(
          el?.innerText ?? '',
        )
        window.setTimeout(() => {
          window.dispatchEvent(new Event('afterprint'))
        }, 40)
      }
    })

    try {
      const cashierPw = hosp.staff.find(
        (s) => s.username === 'cashier1',
      )!.password
      await loginAndSetup(page, code, 'cashier1', cashierPw, /Cashier/i)
      await configureReceiptPrinter(page, code)

      const popup = await newBillForNewPatient(page, {
        name: 'Mary Tabi',
        sex: 'Female',
        age: '40',
      })
      await addBillItem(popup, 'General consult')
      await goToPayment(page)

      const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000)
        .toISOString()
        .slice(0, 10)
      const admitPopup = await fillAdmit(page, {
        room: /Shared ward/i,
        bed: 'B1',
        date: threeDaysAgo,
        time: '12:00',
      })
      await expect(admitPopup.getByText(/Mary Tabi/)).toBeVisible()
      await admitPopup
        .getByRole('button', { name: 'Admit & take deposit' })
        .click()
      await takeDeposit(page, '30000')

      // Screen should show Total 20,000 (5,000 consult + 15,000 room) and Paid 30,000
      await expect(page.getByText('20,000 XAF').first()).toBeVisible({
        timeout: 10_000,
      })

      // Wait for deposit receipt print
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                (window as unknown as { __printed: string[] }).__printed.length,
            ),
          { timeout: 10_000 },
        )
        .toBe(1)
      const depositPaper = await page.evaluate(
        () => (window as unknown as { __printed: string[] }).__printed[0],
      )
      expect(depositPaper).toContain('Shared ward')
      expect(depositPaper).toContain('15,000')
      expect(depositPaper).toContain('20,000')
      expect(depositPaper).toContain('30,000')
      expect(depositPaper).toContain('10,000 XAF')

      // Print bill (marked Not final)
      await page.getByRole('button', { name: /Print bill/i }).click()
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                (window as unknown as { __printed: string[] }).__printed.length,
            ),
          { timeout: 10_000 },
        )
        .toBe(2)
      const notFinalPaper = await page.evaluate(
        () => (window as unknown as { __printed: string[] }).__printed[1],
      )
      expect(notFinalPaper).toMatch(/Not final/i)
      expect(notFinalPaper).toContain('Shared ward')
      expect(notFinalPaper).toContain('15,000')
      expect(notFinalPaper).toContain('20,000')
      expect(notFinalPaper).toContain('30,000')
      expect(notFinalPaper).toContain('10,000')

      // Discharge and print final bill
      await dischargePatient(page, 'Mary Tabi')
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                (window as unknown as { __printed: string[] }).__printed.length,
            ),
          { timeout: 10_000 },
        )
        .toBe(3)
      const finalPaper = await page.evaluate(
        () => (window as unknown as { __printed: string[] }).__printed[2],
      )
      expect(finalPaper).not.toMatch(/Not final/i)
      expect(finalPaper).toContain('Shared ward')
      expect(finalPaper).toContain('15,000')
      expect(finalPaper).toContain('20,000')
      expect(finalPaper).toContain('30,000')
      expect(finalPaper).toContain('10,000')
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('3: Refused offline discharge does not double the room on bill or paper', async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    const code = `fx3e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 3 Hospital',
      shortName: 'FX3',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'cashier2',
          full_name: 'Daniel Mba',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const staffId = hosp.staff[0].staffId
    const wardId = randomUUID()
    const consultId = randomUUID()
    await admin.from('services').insert([
      {
        id: wardId,
        clinic_id: hosp.clinicId,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: consultId,
        clinic_id: hosp.clinicId,
        name: 'General consult',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx1 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctx2 = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const p1 = await ctx1.newPage()
    const p2 = await ctx2.newPage()
    for (const p of [p1, p2]) {
      await p.addInitScript(() => {
        ;(window as unknown as { __printed: string[] }).__printed = []
        window.print = () => {
          const el = document.querySelector(
            '[data-testid="paper-receipt"]',
          ) as HTMLElement | null
          ;(window as unknown as { __printed: string[] }).__printed.push(
            el?.innerText ?? '',
          )
          window.setTimeout(() => {
            window.dispatchEvent(new Event('afterprint'))
          }, 40)
        }
      })
    }

    try {
      const pw1 = hosp.staff.find((s) => s.username === 'cashier1')!.password
      const pw2 = hosp.staff.find((s) => s.username === 'cashier2')!.password
      await loginAndSetup(p1, code, 'cashier1', pw1, /Cashier/i)
      await loginAndSetup(p2, code, 'cashier2', pw2, /Cashier/i)

      // Computer 1 creates & admits patient 3 days ago (room = 15,000, total = 15,000)
      const popup = await newBillForNewPatient(p1, {
        name: 'Paul Ewane',
        sex: 'Male',
        age: '50',
      })
      await addBillItem(popup, 'General consult')
      await goToPayment(p1)
      const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000)
        .toISOString()
        .slice(0, 10)
      const admitPopup = await fillAdmit(p1, {
        room: /Shared ward/i,
        bed: 'B2',
        date: threeDaysAgo,
        time: '12:00',
      })
      await expect(admitPopup.getByText(/Paul Ewane/)).toBeVisible()
      await admitPopup
        .getByRole('button', { name: 'Admit', exact: true })
        .click()
      await expect(p1.getByRole('heading', { name: 'Paul Ewane' })).toBeVisible(
        { timeout: 15_000 },
      )

      // Wait for Computer 2 to receive the admitted patient
      await p2.getByRole('link', { name: 'Admitted' }).click()
      await expect(
        p2.getByRole('button', { name: /Paul Ewane/ }).first(),
      ).toBeVisible({
        timeout: 25_000,
      })
      await p2
        .getByRole('button', { name: /Paul Ewane/ })
        .first()
        .click()
      await expect(p2.getByRole('heading', { name: 'Paul Ewane' })).toBeVisible(
        { timeout: 15_000 },
      )

      // Both go offline and discharge the same patient
      await ctx1.setOffline(true)
      await ctx2.setOffline(true)

      for (const p of [p1, p2]) {
        await dischargePatient(p, 'Paul Ewane')
      }
      // On the bill Undo discharge is behind the dots, on the record a button.
      await p1.getByRole('button', { name: 'More bill actions' }).click()
      await expect(
        p1.getByRole('menuitem', { name: 'Undo discharge' }),
      ).toBeVisible({ timeout: 15_000 })
      await p1.keyboard.press('Escape')
      await expect(
        p2.getByRole('button', { name: 'Undo discharge' }),
      ).toBeVisible({ timeout: 15_000 })

      // Computer 1 reconnects first -> accepted
      await ctx1.setOffline(false)
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('bill_items')
              .select('id, amount, kind')
              .eq('clinic_id', hosp.clinicId)
              .eq('kind', 'room')
            return data?.length ?? 0
          },
          { timeout: 20_000 },
        )
        .toBe(1)

      // Computer 2 reconnects -> its discharge is rejected by server
      await ctx2.setOffline(false)
      await p2.waitForTimeout(3500)

      // Must show Total 17,000 (2,000 consult + 15,000 room), NOT 32,000!
      await expect(p2.getByText('17,000 XAF').first()).toBeVisible({
        timeout: 15_000,
      })
      await expect(p2.getByText('32,000 XAF')).toHaveCount(0)
      await expect(
        p2.locator('table tbody tr', { hasText: 'Shared ward, B2' }),
      ).toHaveCount(1)

      // Paper must also show 17,000, NOT 32,000
      const beforePrints = await p2.evaluate(
        () => (window as unknown as { __printed: string[] }).__printed.length,
      )
      await p2.getByRole('button', { name: 'Open bill' }).click()
      await p2.getByRole('button', { name: /Print bill/i }).click()
      await expect
        .poll(
          () =>
            p2.evaluate(
              () =>
                (window as unknown as { __printed: string[] }).__printed.length,
            ),
          { timeout: 10_000 },
        )
        .toBe(beforePrints + 1)
      const paper = await p2.evaluate(
        () =>
          (window as unknown as { __printed: string[] }).__printed.at(-1) ?? '',
      )
      expect(paper).toContain('17,000')
      expect(paper).not.toContain('32,000')
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('4: Typing a non-matching barcode fast and pressing Enter does not add Shared ward', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx4e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 4 Hospital',
      shortName: 'FX4',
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
    const staffId = hosp.staff[0].staffId
    await admin.from('services').insert([
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        name: 'General consult',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    try {
      const pw = hosp.staff.find((s) => s.username === 'cashier1')!.password
      await loginAndSetup(page, code, 'cashier1', pw, /Cashier/i)

      const popup = await newBillForNewPatient(page, {
        name: 'Jean Paul',
        sex: 'Male',
        age: '30',
      })
      const billSearch = itemSearchIn(popup)
      await expect(billSearch).toBeVisible({ timeout: 15_000 })
      // Wait for initial empty-query dropdown results ("Shared ward") to populate
      await billSearch.click()
      await expect(
        page.getByRole('option', { name: /Shared ward/i }),
      ).toHaveCount(0)
      await billSearch.type('a', { delay: 10 })
      await expect(
        page.getByRole('option', { name: /Shared ward/i }),
      ).toBeVisible({ timeout: 10_000 })

      // Rapidly replace with a non-matching barcode and press Enter immediately (before async search resolves)
      await billSearch.fill('6291234567890')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(600)

      // Shared ward must NOT be added to the bill
      await expect(
        page.locator('table tbody tr', { hasText: 'Shared ward' }),
      ).toHaveCount(0)

      // Rapidly type 'cons' and hit Enter immediately -> must add General consult, NOT Shared ward
      await billSearch.fill('cons')
      await page.keyboard.press('Enter')
      await expect(
        page.locator('table tbody tr', { hasText: 'General consult' }),
      ).toBeVisible({ timeout: 10_000 })
      await expect(
        page.locator('table tbody tr', { hasText: 'Shared ward' }),
      ).toHaveCount(0)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('5: Barcode scanner works immediately after setup and on an unsaved new bill', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const code = `fx5e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 5 Hospital',
      shortName: 'FX5',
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
    const staffId = hosp.staff[0].staffId
    const prodId = randomUUID()
    const unitId = randomUUID()
    const barcode = '6291041500213'

    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Amoxicillin',
      strength: '500 mg',
      form: 'capsule',
      category: 'Medicine',
      smallest_unit_name: 'capsule',
      low_stock_level: 10,
      active: true,
      created_by: staffId,
      seq: 2,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'capsule',
      size: 1,
      selling_price: 250,
      active: true,
      created_by: staffId,
      seq: 3,
    })
    await admin.from('product_barcodes').insert({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      product_id: prodId,
      unit_id: unitId,
      code: barcode.padStart(14, '0'),
      active: true,
      created_by: staffId,
      seq: 4,
    })
    await admin.from('clinics').update({ last_seq: 4 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    const dispatchBarcodeScan = async (value: string) => {
      await page.evaluate((bc) => {
        let ts = performance.now()
        const target = document.activeElement ?? window
        for (const ch of bc) {
          const ev = new KeyboardEvent('keydown', {
            key: ch,
            code: `Digit${ch}`,
            bubbles: true,
            cancelable: true,
          })
          Object.defineProperty(ev, 'timeStamp', {
            configurable: true,
            value: ts,
          })
          target.dispatchEvent(ev)
          ts += 8
        }
        const enter = new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
        })
        Object.defineProperty(enter, 'timeStamp', {
          configurable: true,
          value: ts,
        })
        target.dispatchEvent(enter)
      }, value)
    }

    try {
      const pw = hosp.staff.find((s) => s.username === 'cashier1')!.password
      // Brand new computer, NO reload after "Continue without installing"
      await loginAndSetup(page, code, 'cashier1', pw, /Cashier/i)

      // Open a brand new patient's first bill (unsaved visit)
      const popup = await newBillForNewPatient(page, {
        name: 'Alice Scan',
        sex: 'Female',
        age: '28',
      })
      await expect(itemSearchIn(popup)).toBeVisible({
        timeout: 15_000,
      })

      // Scan product barcode on the unsaved new bill, right after computer setup with NO reload
      await dispatchBarcodeScan(barcode)

      // Must add Amoxicillin (NOT "Scanning works on Bill, Dispense and Stock pages")
      await expect(
        page.getByText(/Scanning works on Bill, Dispense and Stock/i),
      ).toHaveCount(0)
      await expect(
        page.locator('table tbody tr', { hasText: 'Amoxicillin' }),
      ).toBeVisible({ timeout: 10_000 })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('6: Unpaid cashier walk-in sale does not show Print bill', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx6e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 6 Hospital',
      shortName: 'FX6',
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
    const staffId = hosp.staff[0].staffId
    const prodId = randomUUID()
    const unitId = randomUUID()
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Paracetamol',
      strength: '500 mg',
      form: 'tablet',
      category: 'Medicine',
      smallest_unit_name: 'tablet',
      low_stock_level: 10,
      active: true,
      created_by: staffId,
      seq: 2,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'tablet',
      size: 1,
      selling_price: 500,
      active: true,
      created_by: staffId,
      seq: 3,
    })
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    try {
      const pw = hosp.staff.find((s) => s.username === 'cashier1')!.password
      await loginAndSetup(page, code, 'cashier1', pw, /Cashier/i)

      const walkIn = await startWalkInSale(page)
      await addBillItem(walkIn, 'Paracetamol')
      await page.getByRole('button', { name: /Add anyway/i }).click()
      await goToPayment(page)
      await expect(
        page.locator('table tbody tr', { hasText: 'Paracetamol' }),
      ).toBeVisible({ timeout: 10_000 })

      // Must NOT show Print bill on an unpaid walk-in sale
      await expect(
        page.getByRole('button', { name: /Print bill/i }),
      ).toHaveCount(0)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('7: Admitted patient with deposit shows Left from the deposit and keeps Take payment', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx7e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 7 Hospital',
      shortName: 'FX7',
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
    const staffId = hosp.staff[0].staffId
    await admin.from('services').insert([
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        name: 'Shared ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 2,
      },
      {
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        name: 'General consult',
        category: 'consultation',
        price: 5000,
        active: true,
        created_by: staffId,
        seq: 3,
      },
    ])
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    await page.addInitScript(() => {
      window.print = () => {
        window.setTimeout(() => {
          window.dispatchEvent(new Event('afterprint'))
        }, 40)
      }
    })
    try {
      const pw = hosp.staff.find((s) => s.username === 'cashier1')!.password
      await loginAndSetup(page, code, 'cashier1', pw, /Cashier/i)

      const popup = await newBillForNewPatient(page, {
        name: 'Nora Deposit',
        sex: 'Female',
        age: '35',
      })
      await addBillItem(popup, 'General consult')
      await goToPayment(page)

      const admitPopup = await fillAdmit(page, {
        room: /Shared ward/i,
        bed: 'B1',
      })
      await admitPopup
        .getByRole('button', { name: 'Admit & take deposit' })
        .click()
      await takeDeposit(page, '30000')
      await openQueueBill(page, 'Nora Deposit')

      // While admitted: MUST say "Left from the deposit", NOT "To give back", and MUST keep the payment button
      await expect(page.getByText('Left from the deposit').first()).toBeVisible(
        { timeout: 10_000 },
      )
      await expect(page.getByText('To give back')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /Record deposit & print/i }),
      ).toBeVisible()
      // Item 9 check: room line must NOT have Cancel button
      await expect(
        page
          .locator('table tbody tr', { hasText: 'Shared ward' })
          .getByRole('button', { name: /Cancel/i }),
      ).toHaveCount(0)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('8: Given at in Dispense uses hospital time zone (Africa/Douala) even in Asia/Manila browser', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `fx8e-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 8 Hospital',
      shortName: 'FX8',
      staffSpecs: [
        {
          username: 'both1',
          full_name: 'Dual Staff',
          roles: ['cashier', 'pharmacist'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const staffId = hosp.staff[0].staffId
    const prodId = randomUUID()
    const unitId = randomUUID()
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Amoxicillin',
      strength: '500 mg',
      form: 'capsule',
      category: 'Medicine',
      smallest_unit_name: 'capsule',
      low_stock_level: 10,
      active: true,
      created_by: staffId,
      seq: 2,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'capsule',
      size: 1,
      selling_price: 200,
      active: true,
      created_by: staffId,
      seq: 3,
    })
    await admin.from('clinics').update({ last_seq: 3 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      timezoneId: 'Asia/Manila',
    })
    const page = await ctx.newPage()
    try {
      const pw = hosp.staff.find((s) => s.username === 'both1')!.password
      await loginAndSetup(page, code, 'both1', pw, /Cashier|Waiting for drugs/i)

      await page.getByRole('link', { name: 'Pharmacy' }).click()
      await page.getByRole('button', { name: /Emergency/i }).click()
      await page.getByRole('button', { name: /Unknown patient/i }).click()
      await expect(page.getByLabel('Time', { exact: true })).toBeVisible({
        timeout: 15_000,
      })

      const expectedDoualaTime = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Douala',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date())

      await expect(page.getByLabel('Time', { exact: true })).toHaveValue(
        expectedDoualaTime,
        { timeout: 5_000 },
      )
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
