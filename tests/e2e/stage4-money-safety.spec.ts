import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      window.setTimeout(() => {
        window.dispatchEvent(new Event('afterprint'))
      }, 60)
    }
  })
}

async function gotoAndUnlock(page: Page, url: string, staffFullName: string) {
  await page.goto(url)
  const staffBtn = page.getByRole('button', {
    name: new RegExp(staffFullName, 'i'),
  })
  await expect(staffBtn).toBeVisible({ timeout: 10_000 })
  await staffBtn.click()
  await typePin(page, '1234')
}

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

test.describe('Stage 4: Money, concurrency, permissions, and saved work', () => {
  test('double press, held Enter, and two windows make one payment per press with unique receipt numbers', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4m-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Money Safety Clinic',
      shortName: 'S4 Money',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'admin'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const svcId = randomUUID()
    const ptId = randomUUID()
    const visitId = randomUUID()

    await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'Consult Check',
      category: 'consultation',
      price: 6000,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('patients').insert({
      id: ptId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-9001',
      full_name: 'Pauline Mbah',
      sex: 'female',
      created_by: hosp.staff[0].staffId,
      seq: 11,
    })
    await admin.from('visits').insert({
      id: visitId,
      clinic_id: hosp.clinicId,
      patient_id: ptId,
      visit_number: 'V-09001',
      opened_at: new Date().toISOString(),
      is_walk_in: false,
      is_emergency: false,
      created_by: hosp.staff[0].staffId,
      seq: 12,
    })
    await admin.from('bill_items').insert({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      visit_id: visitId,
      kind: 'service',
      service_id: svcId,
      name: 'Consult Check',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 6000,
      amount: 6000,
      created_by: hosp.staff[0].staffId,
      seq: 13,
    })
    await admin.from('clinics').update({ last_seq: 13 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page1 = await ctx.newPage()
    await stubPrint(page1)

    try {
      await loginAndSetup(
        page1,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
        /Cashier/i,
      )

      // Navigate to seeded bill (full navigation returns to lock screen; unlock with PIN)
      await gotoAndUnlock(
        page1,
        `/h/${code}/cashier/bill/${visitId}`,
        'Grace Ndi',
      )
      await expect(
        page1.getByRole('heading', { name: 'Pauline Mbah' }),
      ).toBeVisible({ timeout: 20_000 })

      // 1. Double click + held Enter repeat on Save and print receipt -> 1 payment only
      await page1.keyboard.press('F4')
      const dlg1 = page1.getByRole('dialog')
      await expect(
        dlg1.getByRole('heading', { name: 'Take payment' }),
      ).toBeVisible()
      await dlg1.getByLabel('Amount').fill('2000')
      const saveBtn = dlg1.getByRole('button', {
        name: 'Save and print receipt',
      })

      // Dispatch a synthetic held-Enter repeat event before clicking twice fast
      await dlg1.locator('form').evaluate((form) => {
        form.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            repeat: true,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
      await saveBtn.evaluate((el) => {
        ;(el as HTMLButtonElement).click()
        ;(el as HTMLButtonElement).click()
      })

      await expect(page1.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page1.getByRole('button', { name: 'Back to Cashier' }).click()

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('payments')
              .select('id, receipt_number, amount')
              .eq('clinic_id', hosp.clinicId)
            return data ?? []
          },
          { timeout: 15_000 },
        )
        .toHaveLength(1)

      // 2. Two windows on the same bill both submit 1,500 at the same moment -> 2 payments, unique receipt numbers
      const page2 = await ctx.newPage()
      await stubPrint(page2)
      await gotoAndUnlock(
        page2,
        `/h/${code}/cashier/bill/${visitId}`,
        'Grace Ndi',
      )
      await gotoAndUnlock(
        page1,
        `/h/${code}/cashier/bill/${visitId}`,
        'Grace Ndi',
      )
      await expect(
        page1.getByRole('heading', { name: 'Pauline Mbah' }),
      ).toBeVisible({
        timeout: 15_000,
      })
      await expect(
        page2.getByRole('heading', { name: 'Pauline Mbah' }),
      ).toBeVisible({
        timeout: 15_000,
      })

      await page1.keyboard.press('F4')
      await page2.keyboard.press('F4')
      const d1 = page1.getByRole('dialog')
      const d2 = page2.getByRole('dialog')
      await d1.getByLabel('Amount').fill('1500')
      await d2.getByLabel('Amount').fill('1500')

      await Promise.all([
        d1.getByRole('button', { name: 'Save and print receipt' }).click(),
        d2.getByRole('button', { name: 'Save and print receipt' }).click(),
      ])

      await expect(page1.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await expect(page2.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('payments')
              .select('receipt_number, amount')
              .eq('clinic_id', hosp.clinicId)
            return data?.length ?? 0
          },
          { timeout: 20_000 },
        )
        .toBe(3)

      const { data: allPays } = await admin
        .from('payments')
        .select('receipt_number')
        .eq('clinic_id', hosp.clinicId)
      const receipts = (allPays ?? []).map((p) => p.receipt_number as string)
      expect(new Set(receipts).size).toBe(3)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Close the day matches screen, paper, and server; next payment lands in next closing', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4c-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Close Equality Clinic',
      shortName: 'S4 Close',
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
    const ptId = randomUUID()

    await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'Lab Malaria',
      category: 'lab',
      price: 5000,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('patients').insert({
      id: ptId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-9101',
      full_name: 'Jean Fotso',
      sex: 'male',
      created_by: hosp.staff[0].staffId,
      seq: 11,
    })
    await admin.from('clinics').update({ last_seq: 11 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    // Capture paper receipt HTML during window.print before afterprint unmounts it
    await page.addInitScript(() => {
      window.print = () => {
        const el = document.querySelector('[data-testid="paper-receipt"]')
        ;(window as unknown as { __lastPaperText?: string }).__lastPaperText =
          el?.textContent ?? ''
        window.setTimeout(() => {
          window.dispatchEvent(new Event('afterprint'))
        }, 60)
      }
    })

    try {
      await loginAndSetup(
        page,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
        /Cashier/i,
      )

      // Make 5,000 cash payment then 1,000 refund => Received 5,000, Refunds 1,000, Expected 4,000
      await page.getByPlaceholder(/Search patient name/i).fill('Jean Fotso')
      await page.getByRole('option', { name: /Jean Fotso/i }).click()
      await expect(
        page.getByRole('heading', { name: 'Jean Fotso' }),
      ).toBeVisible({
        timeout: 15_000,
      })

      const itemSearch = page.getByPlaceholder(/Search services or drugs/i)
      await itemSearch.fill('Lab Malaria')
      await page.getByRole('option', { name: /Lab Malaria/i }).click()
      await page.keyboard.press('F4')
      await page.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page.getByRole('button', { name: 'Back to Cashier' }).click()

      await page.getByText('Jean Fotso').first().click()
      await page.getByRole('button', { name: 'Refund' }).click()
      await page.getByLabel('Refund amount').fill('1000')
      await page.getByLabel('Reason').fill('Overcharge fix')
      await page.getByRole('button', { name: 'Refund and print slip' }).click()
      await expect(page.locator('#root').getByText('C1-00002')).toBeVisible({
        timeout: 10_000,
      })

      // Go to Close shift -> verify screen shows Received 5,000, Refunds 1,000, Expected 4,000
      await page.getByRole('link', { name: 'Close shift' }).click()
      await expect(
        page.getByRole('heading', { name: 'Close shift', level: 1 }),
      ).toBeVisible()
      const cashRow = page.getByRole('row', { name: /Cash/i })
      await expect(cashRow).toContainText('5,000')
      await expect(cashRow).toContainText('1,000')
      await expect(cashRow).toContainText('4,000')

      await page.getByLabel('Cash counted').fill('4000')
      await page.getByRole('button', { name: 'Close shift' }).click()
      await expect(page.getByText('Your shift is closed')).toBeVisible({
        timeout: 10_000,
      })

      // Verify printed paper receipt matches screen EXACTLY
      const paperText = await page.evaluate(
        () =>
          (window as unknown as { __lastPaperText?: string }).__lastPaperText ??
          '',
      )
      expect(paperText).toContain('5,000')
      expect(paperText).toContain('1,000')
      expect(paperText).toContain('4,000')

      // Verify server closing matches screen & paper
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('cash_closings')
              .select('expected_by_method, counted_cash, difference')
              .eq('clinic_id', hosp.clinicId)
            return data ?? []
          },
          { timeout: 20_000 },
        )
        .toHaveLength(1)

      const { data: firstClosing } = await admin
        .from('cash_closings')
        .select('expected_by_method, counted_cash, difference')
        .eq('clinic_id', hosp.clinicId)
        .single()
      expect(firstClosing).toMatchObject({
        expected_by_method: { cash: 4000 },
        counted_cash: 4000,
        difference: 0,
      })

      // Take a new payment RIGHT after closing -> verify it lands in the next closing
      await page.getByRole('button', { name: 'Back to Cashier' }).click()
      await page.getByText('Jean Fotso').first().click()
      await page
        .getByPlaceholder(/Search services or drugs/i)
        .fill('Lab Malaria')
      await page.getByRole('option', { name: /Lab Malaria/i }).click()
      await page.keyboard.press('F4')
      await page.getByLabel('Amount').fill('2500')
      await page.getByRole('button', { name: 'Save and print receipt' }).click()
      await expect(page.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })
      await page.getByRole('button', { name: 'Back to Cashier' }).click()

      await page.getByRole('link', { name: 'Close shift' }).click()
      await expect(page.getByRole('row', { name: /Cash/i })).toContainText(
        '2,500',
      )
      await page.getByLabel('Cash counted').fill('2500')
      await page.getByRole('button', { name: 'Close shift' }).click()
      await expect(page.getByText('Your shift is closed')).toBeVisible({
        timeout: 10_000,
      })

      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('cash_closings')
              .select('expected_by_method')
              .eq('clinic_id', hosp.clinicId)
              .order('closed_at', { ascending: true })
            return data ?? []
          },
          { timeout: 20_000 },
        )
        .toHaveLength(2)

      const { data: closings } = await admin
        .from('cash_closings')
        .select('expected_by_method')
        .eq('clinic_id', hosp.clinicId)
        .order('closed_at', { ascending: true })
      expect(closings![0].expected_by_method).toEqual({ cash: 4000 })
      expect(closings![1].expected_by_method).toEqual({ cash: 2500 })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Pharmacist, Storekeeper, and Viewer cannot open cashier or close-day pages by typing URL', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4p-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Permissions Clinic',
      shortName: 'S4 Perms',
      staffSpecs: [
        {
          username: 'pharm1',
          full_name: 'Dr. Pharm',
          roles: ['pharmacist'],
          must_change_password: false,
        },
        {
          username: 'store1',
          full_name: 'Store Keeper',
          roles: ['storekeeper'],
          must_change_password: false,
        },
        {
          username: 'viewer1',
          full_name: 'Director Viewer',
          roles: ['viewer'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const ptId = randomUUID()
    const visitId = randomUUID()
    await admin.from('patients').insert({
      id: ptId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-9201',
      full_name: 'Secret Patient',
      sex: 'male',
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('visits').insert({
      id: visitId,
      clinic_id: hosp.clinicId,
      patient_id: ptId,
      visit_number: 'V-09201',
      opened_at: new Date().toISOString(),
      is_walk_in: false,
      is_emergency: false,
      created_by: hosp.staff[0].staffId,
      seq: 11,
    })
    await admin.from('clinics').update({ last_seq: 11 }).eq('id', hosp.clinicId)

    try {
      const checks = [
        {
          spec: hosp.staff[0],
          allowedUrl: '/pharmacy',
          heading: /Waiting for drugs|Pharmacy/i,
        },
        { spec: hosp.staff[1], allowedUrl: '/stock', heading: /Stock/i },
        {
          spec: hosp.staff[2],
          allowedUrl: '/reports',
          heading: /Overview|Reports/i,
        },
      ]
      for (const item of checks) {
        const ctx = await browser.newContext({
          viewport: { width: 1366, height: 768 },
        })
        const page = await ctx.newPage()
        try {
          await loginAndSetup(
            page,
            code,
            item.spec.username,
            item.spec.password,
            item.heading,
          )
          const isViewer =
            item.spec.roles.includes('viewer') &&
            !item.spec.roles.includes('cashier') &&
            !item.spec.roles.includes('admin')
          const forbiddenPaths = [
            `/h/${code}/cashier`,
            ...(isViewer ? [] : [`/h/${code}/cashier/bill/${visitId}`]),
            ...(item.spec.roles.includes('pharmacist')
              ? []
              : [`/h/${code}/close-day`]),
          ]
          for (const forbiddenPath of forbiddenPaths) {
            await gotoAndUnlock(page, forbiddenPath, item.spec.full_name)
            await expect(page).toHaveURL(new RegExp(item.allowedUrl), {
              timeout: 10_000,
            })
            await expect(
              page.getByRole('heading', { name: item.heading }),
            ).toBeVisible()
          }
          if (isViewer) {
            // Last Round #3: Viewer may open a bill read-only from Live with zero edit actions
            await gotoAndUnlock(
              page,
              `/h/${code}/cashier/bill/${visitId}`,
              item.spec.full_name,
            )
            await expect(page).toHaveURL(
              new RegExp(`/cashier/bill/${visitId}`),
            )
            await expect(
              page.getByRole('button', { name: /Take payment/i }),
            ).toHaveCount(0)
            await expect(
              page.getByRole('button', { name: /^Admit$/i }),
            ).toHaveCount(0)
            await expect(
              page.getByPlaceholder(/Search services or drugs/i),
            ).toHaveCount(0)
          }
        } finally {
          await ctx.close()
        }
      }
    } finally {
      await deleteE2eHospital(code)
    }
  })

  test('closing browser right at Save and print receipt keeps draft OR saves once, never both', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4r-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Crash Recovery Clinic',
      shortName: 'S4 Crash',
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
    const ptId = randomUUID()
    const visitId = randomUUID()
    const { error: svcErr } = await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'X-Ray Chest',
      category: 'procedure',
      price: 7500,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    expect(svcErr).toBeNull()
    await admin.from('patients').insert({
      id: ptId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-9301',
      full_name: 'Crash Patient',
      sex: 'female',
      created_by: hosp.staff[0].staffId,
      seq: 11,
    })
    await admin.from('visits').insert({
      id: visitId,
      clinic_id: hosp.clinicId,
      patient_id: ptId,
      visit_number: 'V-09301',
      opened_at: new Date().toISOString(),
      is_walk_in: false,
      is_emergency: false,
      created_by: hosp.staff[0].staffId,
      seq: 12,
    })
    await admin.from('clinics').update({ last_seq: 12 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page1 = await ctx.newPage()
    await stubPrint(page1)

    try {
      await loginAndSetup(
        page1,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
        /Cashier/i,
      )
      await gotoAndUnlock(
        page1,
        `/h/${code}/cashier/bill/${visitId}`,
        'Grace Ndi',
      )
      await expect(
        page1.getByRole('heading', { name: 'Crash Patient' }),
      ).toBeVisible({ timeout: 20_000 })

      await page1
        .getByPlaceholder(/Search services or drugs/i)
        .fill('X-Ray Chest')
      await page1.getByRole('option', { name: /X-Ray Chest/i }).click()
      await expect(page1.getByText('Unsaved', { exact: true })).toBeVisible()
      await page1.waitForTimeout(150)

      await page1.keyboard.press('F4')
      const saveBtn = page1.getByRole('button', {
        name: 'Save and print receipt',
      })
      await expect(saveBtn).toBeVisible()

      // Press Save and close the tab immediately
      await saveBtn.click({ noWaitAfter: true })
      await page1.close()

      // Reopen hospital in a fresh tab inside the same context (same IndexedDB)
      const page2 = await ctx.newPage()
      await stubPrint(page2)
      await page2.goto(`/h/${code}/`)
      await expect(page2.getByText('Grace Ndi')).toBeVisible({
        timeout: 20_000,
      })
      await page2.getByText('Grace Ndi').click()
      await typePin(page2, '1234')

      // Navigate to the bill and inspect IndexedDB directly: EITHER (draft present & 0 payments) OR (1 payment & 0 draft)
      await gotoAndUnlock(
        page2,
        `/h/${code}/cashier/bill/${visitId}`,
        'Grace Ndi',
      )
      await expect(
        page2.getByRole('heading', { name: 'Crash Patient' }),
      ).toBeVisible({ timeout: 15_000 })
      await page2.waitForTimeout(2000)

      const state = await page2.evaluate(
        async ({ hospCode, targetVisitId }) => {
          const dbName = `mpg-carehub-${hospCode}`
          const req = indexedDB.open(dbName)
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
          })
          const readAll = (store: string) =>
            new Promise<Array<Record<string, unknown>>>((resolve) => {
              const tx = db.transaction(store, 'readonly')
              const r = tx.objectStore(store).getAll()
              r.onsuccess = () => resolve(r.result)
            })
          const [payments, drafts] = await Promise.all([
            readAll('payments'),
            readAll('drafts'),
          ])
          db.close()
          const billDrafts = drafts.filter(
            (d) => d.screen === `bill:${targetVisitId}`,
          )
          return {
            paymentsCount: payments.length,
            billDraftsCount: billDrafts.length,
            allDraftScreens: drafts.map((d) => String(d.screen)),
          }
        },
        { hospCode: code, targetVisitId: visitId },
      )

      const savedOnceOnly =
        state.paymentsCount === 1 && state.billDraftsCount === 0
      const draftKeptOnly =
        state.paymentsCount === 0 && state.billDraftsCount === 1
      expect(
        savedOnceOnly || draftKeptOnly,
        `Unexpected state after crash: ${JSON.stringify(state)}`,
      ).toBe(true)

      const { data: serverPays } = await admin
        .from('payments')
        .select('id')
        .eq('clinic_id', hosp.clinicId)
      expect((serverPays ?? []).length).toBeLessThanOrEqual(1)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('offline bill and payment sync to a second computer without reloading', async ({
    browser,
  }) => {
    test.setTimeout(180_000)

    const code = `s4s-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Stage 4 Offline Sync Clinic',
      shortName: 'S4 Sync',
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
    await admin.from('services').insert({
      id: svcId,
      clinic_id: hosp.clinicId,
      name: 'Sync Consultation',
      category: 'consultation',
      price: 4000,
      active: true,
      created_by: hosp.staff[0].staffId,
      seq: 10,
    })
    await admin.from('clinics').update({ last_seq: 10 }).eq('id', hosp.clinicId)

    const ctxA = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const ctxB = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const pageA = await ctxA.newPage()
    const pageB = await ctxB.newPage()
    await stubPrint(pageA)
    await stubPrint(pageB)

    try {
      await loginAndSetup(
        pageA,
        code,
        hosp.staff[0].username,
        hosp.staff[0].password,
        /Cashier/i,
      )
      await loginAndSetup(
        pageB,
        code,
        hosp.staff[1].username,
        hosp.staff[1].password,
        /Cashier/i,
      )

      // Computer A goes offline, registers patient, adds item, takes payment
      await ctxA.setOffline(true)
      await pageA.keyboard.press('F2')
      await pageA.getByLabel('Full name').fill('Offline Live Patient')
      await pageA.getByRole('radio', { name: 'Female' }).click()
      await pageA.getByRole('textbox', { name: 'Age' }).fill('29')
      await pageA.getByRole('button', { name: /Save and open bill/i }).click()

      await expect(
        pageA.getByRole('heading', { name: 'Offline Live Patient' }),
      ).toBeVisible({ timeout: 15_000 })
      await pageA
        .getByPlaceholder(/Search services or drugs/i)
        .fill('Sync Consultation')
      await pageA.getByRole('option', { name: /Sync Consultation/i }).click()
      await pageA.keyboard.press('F4')
      await pageA
        .getByRole('button', { name: 'Save and print receipt' })
        .click()
      await expect(pageA.getByText('Payment saved')).toBeVisible({
        timeout: 10_000,
      })

      // Computer B does NOT have it yet
      await expect(pageB.getByText('Offline Live Patient')).toHaveCount(0)

      // Computer A comes back online -> Computer B receives via live sync WITHOUT reload!
      await ctxA.setOffline(false)
      await expect(pageB.getByText('Offline Live Patient')).toBeVisible({
        timeout: 25_000,
      })
      await expect(
        pageB.getByRole('row', { name: /Offline Live Patient/i }),
      ).toContainText('4,000')
      await expect(
        pageB.getByRole('row', { name: /Offline Live Patient/i }),
      ).toContainText('Paid')
    } finally {
      await ctxA.close()
      await ctxB.close()
      await deleteE2eHospital(code)
    }
  })
})
