import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  registerPatientViaUi,
} from './helpers/supabaseE2e.js'

test.describe('Stage 3 PR #4 Follow-up Fixes (TDD)', () => {
  test('Point 1: computer setup advances immediately when register_device or reserve_numbers is delayed 1.5s', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const code = `fup1-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Slow Setup Clinic',
      shortName: 'Slow Setup',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx1 = await browser.newContext()
    const ctx2 = await browser.newContext()
    try {
      // A) Delay register_device by 1.5s
      const p1 = await ctx1.newPage()
      await ctx1.route('**/rest/v1/rpc/register_device', async (route) => {
        await new Promise((r) => setTimeout(r, 1500))
        await route.continue()
      })
      await p1.goto(`/h/${code}/`)
      await p1.getByLabel('Username').fill(hosp.staff[0].username)
      await p1.getByLabel('Password').fill(hosp.staff[0].password)
      await p1.getByRole('button', { name: 'Log in' }).click()
      await p1.locator('[data-slot="pin-field"] input').first().fill('1111')
      await p1.locator('[data-slot="pin-field"] input').nth(1).fill('1111')
      await p1
        .getByRole('button', { name: 'Continue without installing' })
        .click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible({
        timeout: 20_000,
      })

      // B) Delay reserve_numbers by 1.5s on a fresh computer (devices arrives early via pull_changes)
      const p2 = await ctx2.newPage()
      await ctx2.route('**/rest/v1/rpc/reserve_numbers', async (route) => {
        await new Promise((r) => setTimeout(r, 1500))
        await route.continue()
      })
      await p2.goto(`/h/${code}/`)
      await p2.getByLabel('Username').fill(hosp.staff[0].username)
      await p2.getByLabel('Password').fill(hosp.staff[0].password)
      await p2.getByRole('button', { name: 'Log in' }).click()
      await p2.locator('[data-slot="pin-field"] input').first().fill('1111')
      await p2.locator('[data-slot="pin-field"] input').nth(1).fill('1111')
      await p2
        .getByRole('button', { name: 'Continue without installing' })
        .click()
      await expect(p2.getByRole('heading', { name: 'Cashier' })).toBeVisible({
        timeout: 20_000,
      })
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('Point 2: Edit details draft keeps only changed fields across reload so remote phone update is preserved', async ({
    browser,
  }) => {
    test.setTimeout(45_000)
    const code = `fup2-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Draft Merge Clinic',
      shortName: 'Draft Merge',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'cashier2',
          full_name: 'Daniel Fon',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx1 = await browser.newContext()
    const ctx2 = await browser.newContext()
    try {
      const p1 = await ctx1.newPage()
      const p2 = await ctx2.newPage()
      await Promise.all([
        completeBrowserOnboarding(p1, {
          code,
          username: hosp.staff[0].username,
          password: hosp.staff[0].password,
          pin: '1111',
          computerName: 'Desk 1',
        }),
        completeBrowserOnboarding(p2, {
          code,
          username: hosp.staff[1].username,
          password: hosp.staff[1].password,
          pin: '2222',
          computerName: 'Desk 2',
        }),
      ])

      await p1.getByRole('link', { name: 'Patients' }).click()
      await registerPatientViaUi(p1, {
        name: 'Mirabel Tabi',
        phone: '677001122',
      })
      await expect(p1.getByText('Waiting', { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      })
      await expect(p1.getByRole('button', { name: /^Online\./ })).toBeVisible({
        timeout: 15_000,
      })

      await p2.getByRole('link', { name: 'Patients' }).click()
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p2.getByText('Mirabel Tabi')).toBeVisible({
        timeout: 15_000,
      })

      // On Desk 1: open Edit details and change ONLY Address, then reload browser
      await p1.getByRole('button', { name: 'Edit details' }).click()
      await p1.getByLabel(/Address/i).fill('New Market Road')
      await p1.waitForTimeout(200)
      await p1.reload()
      await expect(p1.getByRole('button', { name: /Grace Ndi/ })).toBeVisible()

      // While Desk 1 is locked, Desk 2 changes Mirabel Tabi's phone number on the server
      await p2
        .getByRole('button', { name: /Mirabel Tabi/ })
        .click({ timeout: 10_000 })
      await p2
        .getByRole('button', { name: 'Edit details' })
        .click({ timeout: 10_000 })
      await p2.getByLabel(/Phone/i).fill('699887766', { timeout: 10_000 })
      await p2.getByRole('button', { name: /^Save/ }).click({ timeout: 10_000 })
      await expect(p2.getByText('699887766')).toBeVisible({ timeout: 15_000 })
      await expect(p2.getByText('Waiting', { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      })
      await expect(p2.getByRole('button', { name: /^Online\./ })).toBeVisible({
        timeout: 15_000,
      })

      // Unlock Desk 1: draft reopens Edit details with Address preserved and remote phone applied
      await p1
        .getByRole('button', { name: /Grace Ndi/ })
        .click({ timeout: 10_000 })
      await expect(
        p1.locator('[data-slot="pin-field"] input').first(),
      ).toBeVisible()
      for (const d of '1111') await p1.keyboard.press(d)
      await expect(p1.getByLabel(/Address/i)).toHaveValue('New Market Road', {
        timeout: 15_000,
      })
      await expect(p1.getByLabel(/Phone/i)).toHaveValue('699887766', {
        timeout: 15_000,
      })
      await p1.getByRole('button', { name: /^Save/ }).click({ timeout: 10_000 })
      await expect(p1.getByText('699887766')).toBeVisible({ timeout: 15_000 })
      await expect(p1.getByText('New Market Road')).toBeVisible()

      // Confirm on server both remote phone and local address survived
      const admin = makeE2eAdminClient()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('patients')
            .select('phone, address')
            .eq('clinic_id', hosp.clinicId)
            .eq('full_name', 'Mirabel Tabi')
            .single()
          return data
        })
        .toEqual({ phone: '699887766', address: 'New Market Road' })
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('Point 3: Services empty row stays visible at 100+, and 130 services & 130 drugs enter cleanly by keyboard at 80ms/key', async ({
    browser,
  }) => {
    test.setTimeout(300_000)
    const code = `fup3-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Scale Setup Clinic',
      shortName: 'Scale Setup',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin'],
          must_change_password: false,
        },
      ],
    })

    const admin = makeE2eAdminClient()
    // Seed 100 existing services so Services tests the visible blank row beyond row 100,
    // and 130 existing drugs so Prices and stock tests Enter across row 100 -> 130
    const staffId = hosp.staff[0].staffId
    const svcRows = Array.from({ length: 100 }, (_, i) => ({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      name: `Base Service ${String(i + 1).padStart(3, '0')}`,
      category: 'other',
      price: 500,
      active: true,
      created_by: staffId,
      seq: i + 10,
    }))
    const prodRows: Array<Record<string, unknown>> = []
    const unitRows: Array<Record<string, unknown>> = []
    for (let i = 1; i <= 130; i += 1) {
      const pid = randomUUID()
      prodRows.push({
        id: pid,
        clinic_id: hosp.clinicId,
        name: `Drug ${String(i).padStart(3, '0')}`,
        form: 'tablet',
        category: 'tablet',
        smallest_unit_name: 'tablet',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 200 + i,
      })
      unitRows.push({
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: pid,
        name: 'tablet',
        size: 1,
        selling_price: null,
        active: true,
        created_by: staffId,
        seq: 400 + i,
      })
    }
    const { error: svcInsErr } = await admin.from('services').insert(svcRows)
    if (svcInsErr) throw svcInsErr
    const { error: prodInsErr } = await admin.from('products').insert(prodRows)
    if (prodInsErr) throw prodInsErr
    const { error: unitInsErr } = await admin
      .from('product_units')
      .insert(unitRows)
    if (unitInsErr) throw unitInsErr
    await admin
      .from('clinics')
      .update({ last_seq: 600 })
      .eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    const page = await ctx.newPage()
    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await page.getByRole('link', { name: 'Settings' }).click()

      // Services: with 100 existing services, the empty new-service row is ALREADY visible without pressing Show more
      await page.getByRole('radio', { name: 'Services' }).click()
      await expect(page.locator('table tbody tr')).toHaveCount(101)
      const blankInput = page
        .locator('table tbody tr')
        .last()
        .locator('input')
        .first()
      await expect(blankInput).toHaveValue('')

      // Start at the empty row and add 30 more services (101..130) by keyboard at 80ms/key using Enter
      await blankInput.focus()
      for (let i = 101; i <= 130; i += 1) {
        await page.keyboard.type(`S${i}`, { delay: 80 })
        await page.keyboard.press('Enter', { delay: 80 })
        await page.keyboard.press('Enter', { delay: 80 })
        await page.keyboard.type(String(100 + i), { delay: 80 })
        await page.keyboard.press('Enter', { delay: 80 })
      }
      await expect
        .poll(
          async () =>
            (
              await admin
                .from('services')
                .select('id')
                .eq('clinic_id', hosp.clinicId)
            ).data?.length ?? 0,
          { timeout: 30_000 },
        )
        .toBe(130)

      // Prices and stock: Enter through all 130 drugs (crossing row 100 cleanly) at 80ms/key
      await page.getByRole('radio', { name: 'Prices and stock' }).click()
      await expect(page.getByLabel('Price 1', { exact: true })).toBeVisible()
      await page.getByLabel('Price 1', { exact: true }).focus()
      for (let i = 1; i <= 130; i += 1) {
        await page.keyboard.type('50', { delay: 80 })
        await page.keyboard.press('Enter', { delay: 80 })
        await page.keyboard.press('Enter', { delay: 80 })
      }
      await expect(page.getByLabel('Price 130', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect
        .poll(
          async () =>
            (
              await admin
                .from('product_units')
                .select('id')
                .eq('clinic_id', hosp.clinicId)
                .eq('selling_price', 50)
            ).data?.length ?? 0,
          { timeout: 30_000 },
        )
        .toBe(130)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Points 5, 6, 7: rejects prices > 99,999,999 in EN/FR without showing Saved, uses hospital timezone in Connection dialog, and shows cause-specific Needs attention hints', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const code = `fup567-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Attention Timezone Clinic',
      shortName: 'Attention Clinic',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin'],
          must_change_password: false,
        },
      ],
    })

    const admin = makeE2eAdminClient()
    // Hospital timezone far from UTC so local-timezone bugs stand out unmistakably
    await admin
      .from('clinics')
      .update({ time_zone: 'Pacific/Honolulu' })
      .eq('id', hosp.clinicId)

    const prodA = randomUUID()
    const unitA = randomUUID()
    const prodB = randomUUID()
    const unitB = randomUUID()
    const staffId = hosp.staff[0].staffId
    const { error: pErr } = await admin.from('products').insert([
      {
        id: prodA,
        clinic_id: hosp.clinicId,
        name: 'Paracetamol',
        strength: '500 mg',
        form: 'tablet',
        category: 'tablet',
        smallest_unit_name: 'tablet',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 10,
      },
      {
        id: prodB,
        clinic_id: hosp.clinicId,
        name: 'Amoxicillin',
        strength: '250 mg',
        form: 'capsule',
        category: 'capsule',
        smallest_unit_name: 'capsule',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 11,
      },
    ])
    if (pErr) throw pErr
    const { error: uErr } = await admin.from('product_units').insert([
      {
        id: unitA,
        clinic_id: hosp.clinicId,
        product_id: prodA,
        name: 'tablet',
        size: 1,
        selling_price: 100,
        active: true,
        created_by: staffId,
        seq: 12,
      },
      {
        id: unitB,
        clinic_id: hosp.clinicId,
        product_id: prodB,
        name: 'capsule',
        size: 1,
        selling_price: 200,
        active: true,
        created_by: staffId,
        seq: 13,
      },
    ])
    if (uErr) throw uErr
    const { error: bErr } = await admin.from('product_barcodes').insert({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      product_id: prodA,
      unit_id: unitA,
      code: '5060001000019',
      active: true,
      created_by: staffId,
      seq: 14,
    })
    if (bErr) throw bErr
    await admin.from('clinics').update({ last_seq: 15 }).eq('id', hosp.clinicId)

    const ctx = await browser.newContext({
      timezoneId: 'Europe/Paris',
    })
    const page = await ctx.newPage()
    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })

      // Point 6: Top bar last sync time matches Pacific/Honolulu, NOT Europe/Paris — verify Connection dialog matches top bar
      const topStatusBtn = page.getByRole('button', { name: /^Online\./ })
      await expect(topStatusBtn).toBeVisible({ timeout: 15_000 })
      const topStatusText = (await topStatusBtn.textContent()) ?? ''
      const topTimeMatch = /(\d{2}:\d{2})/.exec(topStatusText)
      expect(topTimeMatch).not.toBeNull()
      const expectedHospitalTime = topTimeMatch![1]

      await topStatusBtn.click()
      await expect(page.getByText('Connection')).toBeVisible()
      await expect(
        page.getByText(expectedHospitalTime, { exact: true }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Close' }).click()

      // Point 5: Services refuses > 99,999,999 (17 digits) in EN and FR
      await page.getByRole('link', { name: 'Settings' }).click()
      await page.getByRole('radio', { name: 'Services' }).click()
      await page.getByLabel('Name 1').fill('Overcap Service')
      await page.getByLabel('Price 1').fill('12345678901234567')
      await page.getByLabel('Price 1').blur()
      await expect(page.getByText('Enter 99,999,999 or less.')).toBeVisible()
      await expect(page.getByText('Saved', { exact: true })).toHaveCount(0)

      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(page.getByText('Entrez 99 999 999 ou moins.')).toBeVisible()
      await page.getByRole('radio', { name: 'English' }).click()
      await page.getByLabel('Price 1').fill('2500')
      await page.getByLabel('Price 1').blur()
      await expect(
        page.getByText('Saved', { exact: true }).first(),
      ).toBeVisible({
        timeout: 10_000,
      })

      await expect
        .poll(
          async () =>
            (
              await admin
                .from('services')
                .select('id')
                .eq('clinic_id', hosp.clinicId)
                .eq('name', 'Overcap Service')
            ).data?.length ?? 0,
          { timeout: 15_000 },
        )
        .toBe(1)
      await expect(
        page.getByRole('button', { name: /^Online\. Last sync \d{2}:\d{2}$/ }),
      ).toBeVisible({ timeout: 15_000 })

      // Point 5 (server-rejected row never says "Saved"): intercept push_ops to reject Prices row
      await page.getByRole('radio', { name: 'Prices and stock' }).click()
      await page.route('**/rest/v1/rpc/push_ops', async (route) => {
        const body = route.request().postDataJSON() as {
          p_ops?: Array<{ op_id: string }>
        }
        const results = (body.p_ops ?? []).map((op) => ({
          op_id: op.op_id,
          status: 'rejected',
          reason: 'invalid_content',
          detail: 'selling_price_range',
        }))
        await route.fulfill({ status: 200, json: results })
      })
      const amoxRow = page.locator('table tbody tr', { hasText: 'Amoxicillin' })
      await amoxRow.locator('input').first().fill('350')
      await amoxRow.locator('input').first().blur()
      await expect(amoxRow.getByText('Needs attention')).toBeVisible({
        timeout: 10_000,
      })
      await expect(amoxRow.getByText('Saved', { exact: true })).toHaveCount(0)
      await page.unroute('**/rest/v1/rpc/push_ops')

      // Set aside that synthetic rejected op cleanly before Point 7
      await page.getByRole('button', { name: /needs? attention/i }).click()
      await page.getByRole('button', { name: 'Set aside' }).click()
      await page.getByLabel('Reason').fill('Clear test price rejection')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Set aside' })
        .click()
      await expect(page.getByText(/Waiting to be sent\s*0/)).toBeVisible({
        timeout: 15_000,
      })
      await page.getByRole('button', { name: 'Close' }).click()
      await expect(page.getByRole('button', { name: /^Online\./ })).toBeVisible(
        {
          timeout: 15_000,
        },
      )

      // Point 7: Barcode conflict rejected by real server shows barcode-specific hint (NOT "Settings, Staff") in EN & FR
      const { error: b2Err } = await admin.from('product_barcodes').insert({
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        product_id: prodA,
        unit_id: unitA,
        code: '05060001000022',
        active: true,
        created_by: staffId,
        seq: 16,
      })
      if (b2Err) throw b2Err
      await admin
        .from('clinics')
        .update({ last_seq: 16 })
        .eq('id', hosp.clinicId)

      await ctx.setOffline(true)
      await page
        .locator('tr', { hasText: 'Amoxicillin' })
        .getByRole('button', { name: /Amoxicillin/ })
        .click()
      await page.getByRole('button', { name: 'Add barcode' }).click()
      await page
        .getByRole('textbox', { name: 'Barcode' })
        .fill('05060001000022')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Add barcode' })
        .click()

      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      const problemBtn = page.getByRole('button', {
        name: /needs? attention/i,
      })
      await expect(problemBtn).toBeVisible({ timeout: 20_000 })
      await problemBtn.click()

      await expect(
        page.getByText(
          'Remove the barcode from the other product first, or press Set aside.',
        ),
      ).toBeVisible()
      await expect(page.getByText(/Settings, Staff/)).toHaveCount(0)

      await page.getByRole('button', { name: 'Close' }).click()
      await page.getByRole('radio', { name: 'Français' }).click()
      await page.getByRole('button', { name: /à vérifier/i }).click()
      await expect(
        page.getByText(
          "Retirez d'abord le code-barres de l'autre produit ou appuyez sur Écarter.",
        ),
      ).toBeVisible()
      await expect(page.getByText(/Paramètres, Personnel/)).toHaveCount(0)

      // Confirm role/account causes DO show the Settings, Staff hint
      await page.getByRole('button', { name: 'Écarter' }).click()
      await page
        .getByRole('dialog')
        .last()
        .getByRole('textbox')
        .fill('Clear test barcode conflict')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Écarter' })
        .click()
      await page.getByRole('button', { name: 'Fermer' }).click()
      await page.getByRole('radio', { name: 'English' }).click()

      await page.route('**/rest/v1/rpc/push_ops', async (route) => {
        const body = route.request().postDataJSON() as {
          p_ops?: Array<{ op_id: string }>
        }
        const results = (body.p_ops ?? []).map((op) => ({
          op_id: op.op_id,
          status: 'rejected',
          reason: 'forbidden_role',
        }))
        await route.fulfill({ status: 200, json: results })
      })
      await page.getByRole('button', { name: 'Add barcode' }).click()
      await page
        .getByRole('textbox', { name: 'Barcode' })
        .fill('05060001000091')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Add barcode' })
        .click()
      await expect(
        page.getByRole('button', { name: /needs? attention/i }),
      ).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: /needs? attention/i }).click()
      await expect(page.getByText(/Settings, Staff/)).toBeVisible()
      await page.unroute('**/rest/v1/rpc/push_ops')
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
