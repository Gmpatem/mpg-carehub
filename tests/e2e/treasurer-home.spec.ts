import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
} from './helpers/supabaseE2e.js'

test('Treasurer Home uses real financial data, links, responsive layouts and offline reads', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const code = `tr-home-${randomUUID().slice(0, 8)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Palm Valley Test Hospital',
    shortName: 'Palm Valley Hospital',
    staffSpecs: [
      {
        username: 'treasurer1',
        full_name: 'Alice Nfor',
        roles: ['treasurer'],
        must_change_password: false,
      },
      {
        username: 'cashier1',
        full_name: 'Marie Tchoumi',
        roles: ['cashier'],
        must_change_password: false,
      },
    ],
  })
  const ctx = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 900 },
    timezoneId: 'Africa/Douala',
  })
  try {
    const admin = makeE2eAdminClient()
    const cashier = hosp.staff.find((s) => s.username === 'cashier1')!.staffId
    const base = { clinic_id: hosp.clinicId, created_by: cashier, seq: 1 }
    const device = randomUUID(),
      patient = randomUUID(),
      visit = randomUUID()
    const now = new Date().toISOString()
    const put = async (table: string, rows: object | object[]) => {
      const { error } = await admin.from(table).insert(rows)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
    const { error } = await admin
      .from('clinics')
      .update({
        cash_handover_receiver: 'treasurer',
        cash_handover_enabled: true,
        cash_handover_from: '2020-01-01T00:00:00Z',
      })
      .eq('id', hosp.clinicId)
    if (error) throw error
    await put('devices', {
      ...base,
      id: device,
      device_number: 70,
      label: 'Cashier 1',
      department: 'cashier',
      last_seen: now,
    })
    await put('patients', {
      ...base,
      id: patient,
      patient_number: 'P-9001',
      full_name: 'Daniel Meka',
      sex: 'male',
      is_unknown_patient: false,
    })
    await put('visits', {
      ...base,
      id: visit,
      patient_id: patient,
      visit_number: 'V-9001',
      is_walk_in: false,
      is_emergency: false,
      opened_at: now,
    })
    await put('bill_items', {
      ...base,
      id: randomUUID(),
      visit_id: visit,
      kind: 'service',
      name: 'Test consultation',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 800000,
      amount: 800000,
      created_at: now,
    })
    await put('payments', [
      ...(['cash', 'mtn_momo', 'orange_money'] as const).map((method, i) => ({
        ...base,
        id: randomUUID(),
        visit_id: visit,
        receipt_number: `C70-0000${i + 1}`,
        kind: 'payment',
        method,
        amount: [454000, 126000, 87000][i],
        device_id: device,
        taken_at: now,
        created_at: now,
      })),
      {
        ...base,
        id: randomUUID(),
        visit_id: visit,
        receipt_number: 'C70-00004',
        kind: 'refund',
        method: 'cash',
        amount: -8000,
        reason: 'Test refund',
        device_id: device,
        taken_at: now,
        created_at: now,
      },
    ])
    // A paid walk-in on each earlier day gives the chart a realistic week,
    // without adding old patient debts to today's named patient's balance.
    for (const [i, amount] of [
      608000, 548000, 490000, 565000, 440000, 510000,
    ].entries()) {
      const at = new Date(Date.parse(now) - (i + 1) * 86400000).toISOString()
      const historicalVisit = randomUUID()
      await put('visits', {
        ...base,
        id: historicalVisit,
        patient_id: null,
        visit_number: `V-91${i}`,
        is_walk_in: true,
        is_emergency: false,
        opened_at: at,
      })
      await put('bill_items', {
        ...base,
        id: randomUUID(),
        visit_id: historicalVisit,
        kind: 'service',
        name: 'Test care',
        unit_name: 'service',
        unit_size: 1,
        quantity: 1,
        unit_price: amount,
        amount,
        created_at: at,
      })
      await put('payments', {
        ...base,
        id: randomUUID(),
        visit_id: historicalVisit,
        receipt_number: `C70-H${i}`,
        kind: 'payment',
        method: 'cash',
        amount,
        device_id: device,
        taken_at: at,
        created_at: at,
      })
    }
    await put('cash_closings', {
      ...base,
      id: randomUUID(),
      cashier_id: cashier,
      device_id: device,
      closed_at: now,
      counted_cash: 185000,
      expected_by_method: { cash: 185000, mtn_momo: 43000 },
      corrections_by_method: {},
      difference: 0,
    })
    const { data: director, error: directorError } = await admin
      .from('staff')
      .select('id')
      .eq('clinic_id', hosp.clinicId)
      .contains('roles', ['admin'])
      .single()
    if (directorError) throw directorError
    const service = randomUUID(),
      priceList = randomUUID()
    await put('services', {
      ...base,
      id: service,
      name: 'Consultation',
      category: 'consultation',
      price: 3000,
      active: true,
    })
    await put('price_lists', {
      ...base,
      created_by: director!.id,
      id: priceList,
      kind: 'prices',
      status: 'waiting',
      entered_by: director!.id,
      entered_at: now,
      items: [
        {
          target_type: 'service',
          target_id: service,
          name: 'Consultation',
          old_price: 3000,
          new_price: 3500,
        },
      ],
    })
    const page = await ctx.newPage()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await completeBrowserOnboarding(page, {
      code,
      username: 'treasurer1',
      password: hosp.staff.find((s) => s.username === 'treasurer1')!.password,
      pin: '1234',
      computerName: 'Office 1',
    })
    await page
      .getByRole('navigation')
      .getByRole('link', { name: 'Home', exact: true })
      .click()
    const home = page.locator('[data-slot="office-dashboard"]')
    await expect(home).toBeVisible()
    await expect(home.getByText('185,000 XAF', { exact: true })).toBeVisible()
    await expect(
      home.getByRole('button', { name: /Received today 667,000 XAF/ }),
    ).toBeVisible()
    await expect(
      home.getByRole('button', { name: /Net collections 659,000 XAF/ }),
    ).toBeVisible()
    await expect(home.getByText('Cashier 1', { exact: true })).toBeVisible()
    await expect(home.getByText(/Marie Tchoumi/)).toBeVisible()
    await expect(
      home.getByRole('button', { name: /Take payment|Refund|Dispense/ }),
    ).toHaveCount(0)
    await expect(
      home.getByRole('button', { name: 'Review & receive' }),
    ).toBeVisible()
    const out = process.env.PICTURES
      ? 'docs/review/treasurer-home'
      : 'test-results/treasurer-home'
    mkdirSync(out, { recursive: true })
    for (const [width, height] of [
      [1600, 900],
      [1366, 768],
      [1920, 1080],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: width!, height: height! })
      await page.evaluate(() => document.fonts.ready)
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(1)
      await page.screenshot({ path: `${out}/home-en-${width}.png` })
    }
    await page.setViewportSize({ width: 1600, height: 900 })
    await home.getByRole('button', { name: /Pending price approval/ }).click()
    const popup = page.getByRole('dialog', { name: 'Review proposed prices' })
    await expect(popup.getByText('3,500 XAF')).toBeVisible()
    await page.screenshot({ path: `${out}/price-approval-en.png` })
    await popup.getByRole('button', { name: 'Refuse', exact: true }).click()
    await expect(
      popup.getByRole('button', { name: 'Refuse', exact: true }),
    ).toBeDisabled()
    await popup
      .getByRole('textbox', { name: /Reason for refusal/ })
      .fill('Please check the agreed prices.')
    await page.keyboard.press('Escape')
    await expect(popup).toBeHidden()
    await home.getByRole('button', { name: /Net collections/ }).click()
    await expect(page).toHaveURL(/reports\/money\?date=/)
    await page.goBack()
    await home.getByRole('button', { name: /Owed by patients/ }).click()
    await expect(page).toHaveURL(/reports\/debts/)
    await page.goBack()
    await home.getByRole('button', { name: 'Review & receive' }).click()
    await expect(page).toHaveURL(/reports\/to-receive/)
    await page.goBack()
    const start = Date.now()
    await expect(home).toBeVisible()
    expect(Date.now() - start).toBeLessThan(1000)
    await ctx.setOffline(true)
    await expect(home.getByText('185,000 XAF', { exact: true })).toBeVisible()
    await expect(
      home.getByText('This computer is offline', { exact: true }),
    ).toBeVisible()
    await page.screenshot({ path: `${out}/home-offline.png` })
    await ctx.setOffline(false)
    await page.getByRole('button', { name: /Alice Nfor/ }).click()
    await page.getByRole('radio', { name: 'Français', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(
      home.getByRole('heading', { name: 'Espèces en attente pour vous' }),
    ).toBeVisible()
    for (const [width, height] of [
      [1600, 900],
      [1366, 768],
      [1920, 1080],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: width!, height: height! })
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(1)
      await page.screenshot({ path: `${out}/home-fr-${width}.png` })
    }
    await page.setViewportSize({ width: 1600, height: 900 })
    await home
      .getByRole('button', { name: /Prix en attente d’approbation/ })
      .click()
    await page.screenshot({ path: `${out}/price-approval-fr.png` })
    await page
      .getByRole('button', { name: 'Confirmer les prix' })
      .evaluate((button: HTMLButtonElement) => {
        button.click()
        button.click()
      })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(
      home.getByRole('button', { name: /Prix en attente d’approbation/ }),
    ).toHaveCount(0)
    await expect
      .poll(async () => {
        const { data } = await admin
          .from('price_lists')
          .select('status')
          .eq('id', priceList)
          .single()
        return data?.status
      })
      .toBe('confirmed')
    const { data: savedService } = await admin
      .from('services')
      .select('price')
      .eq('id', service)
      .single()
    expect(savedService?.price).toBe(3500)
    expect(errors).toEqual([])
  } finally {
    await ctx.close()
    await deleteE2eHospital(code)
  }
})

test('Empty Treasurer Home has no receive action or disabled-module activity', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const code = `tr-empty-${randomUUID().slice(0, 8)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Empty Test Hospital',
    shortName: 'Empty Test Hospital',
    modules: ['cashier', 'patients', 'reports', 'settings'],
    staffSpecs: [
      {
        username: 'treasurer1',
        full_name: 'Alice Nfor',
        roles: ['treasurer'],
        must_change_password: false,
      },
    ],
  })
  const ctx = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1366, height: 768 },
  })
  try {
    const page = await ctx.newPage()
    await completeBrowserOnboarding(page, {
      code,
      username: 'treasurer1',
      password: hosp.staff[0]!.password,
      pin: '1234',
      computerName: 'Office 1',
    })
    const home = page.locator('[data-slot="office-dashboard"]')
    await expect(home.getByText('No cash awaits your receipt.')).toBeVisible()
    await expect(
      home.getByRole('button', { name: 'Review & receive' }),
    ).toHaveCount(0)
    await expect(
      home.getByRole('button', { name: /Received today 0 XAF/ }),
    ).toBeVisible()
    await expect(
      home.getByText('No attributable computer activity yet today.'),
    ).toBeVisible()
    await expect(
      home.getByText('Everything looks calm right now.'),
    ).toBeVisible()
    await expect(
      page
        .getByRole('navigation')
        .getByRole('link', { name: /Pharmacy|Stock/ }),
    ).toHaveCount(0)
    if (process.env.PICTURES)
      await page.screenshot({
        path: 'docs/review/treasurer-home/home-empty.png',
      })
  } finally {
    await ctx.close()
    await deleteE2eHospital(code)
  }
})
