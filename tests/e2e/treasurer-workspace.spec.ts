import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  dispatchPageScan,
  makeE2eAdminClient,
} from './helpers/supabaseE2e.js'

test('Treasurer workspace keeps cash accountability, report drilldowns and administration working', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const code = `tr-work-${randomUUID().slice(0, 8)}`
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
      {
        username: 'cashier2',
        full_name: 'Paul Njoya',
        roles: ['cashier'],
        must_change_password: false,
      },
      {
        username: 'pharmacist1',
        full_name: 'Esther Nkem',
        roles: ['pharmacist'],
        must_change_password: false,
      },
      {
        username: 'store1',
        full_name: 'Jean Nfor',
        roles: ['storekeeper'],
        must_change_password: false,
      },
    ],
  })
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 900 },
    timezoneId: 'Africa/Douala',
  })
  try {
    const admin = makeE2eAdminClient()
    const staff = (name: string) =>
      hosp.staff.find((row) => row.username === name)!.staffId
    const cashier = staff('cashier1'),
      cashier2 = staff('cashier2'),
      pharmacist = staff('pharmacist1')
    const device = randomUUID(),
      device2 = randomUUID(),
      pharmacy = randomUUID(),
      stalePharmacy = randomUUID(),
      store = randomUUID()
    const patient = randomUUID(),
      patient2 = randomUUID(),
      visit = randomUUID(),
      visit2 = randomUUID(),
      closing = randomUUID(),
      closing2 = randomUUID(),
      priorClosing = randomUUID()
    const product = randomUUID(),
      unit = randomUUID(),
      line = randomUUID(),
      missingLine = randomUUID(),
      service = randomUUID()
    const now = new Date().toISOString(),
      before = new Date(Date.now() - 86400000).toISOString()
    const base = { clinic_id: hosp.clinicId, created_by: cashier, seq: 1 }
    const put = async (table: string, rows: object | object[]) => {
      const { error } = await admin.from(table).insert(rows)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
    const { error } = await admin
      .from('clinics')
      .update({
        cash_handover_enabled: true,
        cash_handover_receiver: 'treasurer',
        cash_handover_from: '2020-01-01T00:00:00Z',
      })
      .eq('id', hosp.clinicId)
    if (error) throw error
    await put('devices', [
      {
        ...base,
        id: device,
        device_number: 70,
        label: 'Cashier 1',
        department: 'cashier',
        last_seen: now,
      },
      {
        ...base,
        id: device2,
        device_number: 71,
        label: 'Cashier 2',
        department: 'cashier',
        last_seen: now,
      },
      {
        ...base,
        id: pharmacy,
        device_number: 72,
        label: 'Pharmacy 1',
        department: 'pharmacy',
        last_seen: now,
      },
      {
        ...base,
        id: stalePharmacy,
        device_number: 73,
        label: 'Pharmacy 2',
        department: 'pharmacy',
        last_seen: before,
      },
      {
        ...base,
        id: store,
        device_number: 74,
        label: 'Store 1',
        department: 'store',
        last_seen: now,
      },
    ])
    await put('patients', [
      {
        ...base,
        id: patient,
        patient_number: 'P-9001',
        full_name: 'Daniel Meka',
        sex: 'male',
        is_unknown_patient: false,
      },
      {
        ...base,
        id: patient2,
        patient_number: 'P-9002',
        full_name: 'Olivia Nsame',
        sex: 'female',
        is_unknown_patient: false,
      },
    ])
    await put('visits', [
      {
        ...base,
        id: visit,
        patient_id: patient,
        visit_number: 'B-9001',
        is_walk_in: false,
        is_emergency: false,
        opened_at: now,
      },
      {
        ...base,
        id: visit2,
        patient_id: patient2,
        visit_number: 'B-9002',
        is_walk_in: false,
        is_emergency: false,
        opened_at: now,
      },
    ])
    await put('services', {
      ...base,
      id: service,
      name: 'Consultation',
      category: 'consultation',
      price: 3000,
      active: true,
    })
    await put('products', {
      ...base,
      id: product,
      name: 'Paracetamol',
      strength: '500 mg',
      form: 'tablet',
      category: 'medicine',
      smallest_unit_name: 'tablet',
      low_stock_level: 10,
      active: true,
    })
    await put('product_units', {
      ...base,
      id: unit,
      product_id: product,
      name: 'tablet',
      size: 1,
      selling_price: 50,
      active: true,
    })
    await put('product_barcodes', {
      ...base,
      id: randomUUID(),
      product_id: product,
      unit_id: unit,
      code: '05901234123457',
    })
    await put('bill_items', [
      {
        ...base,
        id: randomUUID(),
        visit_id: visit,
        kind: 'service',
        service_id: service,
        name: 'Consultation',
        unit_name: 'service',
        unit_size: 1,
        quantity: 1,
        unit_price: 300000,
        amount: 300000,
        created_at: now,
      },
      {
        ...base,
        id: line,
        visit_id: visit,
        kind: 'product',
        product_id: product,
        name: 'Paracetamol 500 mg',
        unit_name: 'tablet',
        unit_size: 1,
        quantity: 20,
        unit_price: 50,
        amount: 1000,
        created_at: now,
      },
      {
        ...base,
        id: missingLine,
        visit_id: visit,
        kind: 'service',
        name: 'Sterile gauze',
        unit_name: 'pack',
        unit_size: 1,
        quantity: 2,
        unit_price: null,
        amount: null,
        created_at: now,
      },
      {
        ...base,
        id: randomUUID(),
        visit_id: visit2,
        kind: 'service',
        name: 'Laboratory',
        unit_name: 'service',
        unit_size: 1,
        quantity: 1,
        unit_price: 120000,
        amount: 120000,
        created_at: now,
      },
    ])
    await put('cash_closings', [
      {
        ...base,
        id: closing,
        cashier_id: cashier,
        device_id: device,
        closed_at: now,
        counted_cash: 185000,
        expected_by_method: {
          cash: 185000,
          mtn_momo: 43000,
          orange_money: 27000,
        },
        corrections_by_method: {},
        difference: 0,
      },
      {
        ...base,
        created_by: cashier2,
        id: closing2,
        cashier_id: cashier2,
        device_id: device2,
        closed_at: now,
        counted_cash: 96000,
        expected_by_method: { cash: 98000 },
        corrections_by_method: {},
        difference: -2000,
      },
      {
        ...base,
        id: priorClosing,
        cashier_id: cashier,
        device_id: device,
        closed_at: before,
        counted_cash: 5000,
        expected_by_method: { cash: 5000 },
        corrections_by_method: {},
        difference: 0,
      },
    ])
    await put('payments', [
      ...(['cash', 'mtn_momo', 'orange_money'] as const).map(
        (method, index) => ({
          ...base,
          id: randomUUID(),
          visit_id: visit,
          receipt_number: `C70-0000${index + 1}`,
          kind: 'payment',
          method,
          amount: [185000, 43000, 27000][index],
          device_id: device,
          closing_id: closing,
          taken_at: now,
          created_at: now,
        }),
      ),
      {
        ...base,
        created_by: cashier2,
        id: randomUUID(),
        visit_id: visit2,
        receipt_number: 'C71-00001',
        kind: 'payment',
        method: 'cash',
        amount: 98000,
        device_id: device2,
        closing_id: closing2,
        taken_at: now,
        created_at: now,
      },
    ])
    const firstHandover = randomUUID()
    await put('cash_handovers', [
      {
        ...base,
        id: firstHandover,
        closing_id: priorClosing,
        amount_received: 5000,
        difference: 0,
        received_by: staff('treasurer1'),
        received_at: before,
      },
      {
        ...base,
        id: randomUUID(),
        closing_id: priorClosing,
        amount_received: 4500,
        difference: -500,
        reason: 'Test duplicate confirmation',
        received_by: staff('treasurer1'),
        received_at: now,
      },
    ])
    await put('pharmacy_shifts', {
      ...base,
      created_by: pharmacist,
      id: randomUUID(),
      pharmacist_id: pharmacist,
      device_id: pharmacy,
      period_from: new Date(Date.now() - 3600000).toISOString(),
      closed_at: now,
    })
    await put('dispenses', {
      ...base,
      created_by: pharmacist,
      id: randomUUID(),
      visit_id: visit,
      bill_item_id: line,
      quantity: 10,
      kind: 'dispense',
      given_at: now,
      created_at: now,
      device_id: pharmacy,
    })
    await put('issues', {
      ...base,
      id: randomUUID(),
      kind: 'cash_confirmed_twice',
      record_id: priorClosing,
      details: {},
      created_at: now,
    })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await completeBrowserOnboarding(page, {
      code,
      username: 'treasurer1',
      password: hosp.staff.find((row) => row.username === 'treasurer1')!
        .password,
      pin: '1234',
      computerName: 'Office 1',
    })
    const nav = async (name: string) => {
      const link = page
        .getByRole('navigation')
        .getByRole('link', { name: new RegExp(`^${name}(?:\\s|$)`) })
      if ((await link.count()) === 0)
        await page
          .getByRole('navigation')
          .getByRole('button', { name: 'Administration', exact: true })
          .click()
      await link.click()
    }
    const output = process.env.PICTURES
      ? 'docs/review/treasurer-workspace'
      : 'test-results/treasurer-workspace'
    mkdirSync(output, { recursive: true })
    const dialogShots = new Set([
      'live-activity',
      'receive-difference',
      'receive-matched',
      'handover-difference-slip',
      'handover-matched-slip',
      'shift-reports-day',
      'pharmacy-shift',
      'cashier-shift',
      'handover-correction',
      'debt-detail',
      'issue-review',
      'missing-price',
      'staff-edit',
      'staff-add',
      'computer-change',
      'scanner-test',
    ])
    const capture = async (name: string, target: Page = page) => {
      if (dialogShots.has(name))
        await expect(target.getByRole('dialog')).toBeVisible()
      else await expect(target.getByRole('dialog')).toHaveCount(0)
      await expect(target.locator('[data-slot="loading-rows"]')).toHaveCount(0)
      await target.evaluate(() => document.fonts.ready)
      await target.screenshot({ path: `${output}/${name}.png` })
    }
    await nav('Live')
    await expect(
      page.getByRole('button', { name: /Cashier 1.*Open activity/ }),
    ).toBeVisible()
    await page.getByRole('button', { name: /Cashier 1.*Open activity/ }).click()
    let popup = page.getByRole('dialog')
    await expect(popup.getByText('C70-00001', { exact: false })).toBeVisible()
    await expect(popup.getByText('C71-00001', { exact: false })).toHaveCount(0)
    await capture('live-activity')
    await page.keyboard.press('Escape')
    await capture('live-computers')
    await page
      .getByRole('button', { name: /Pharmacy 1.*Open activity/ })
      .click()
    await expect(
      page.getByRole('dialog').getByText(/Paracetamol/),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await nav('To receive')
    await expect(page.getByText('281,000 XAF', { exact: true })).toBeVisible()
    await capture('to-receive')
    await page
      .getByRole('row')
      .filter({ hasText: 'Paul Njoya' })
      .getByRole('button', { name: 'Receive cash', exact: true })
      .click()
    popup = page.getByRole('dialog')
    await popup
      .getByRole('textbox', { name: 'Cash actually received' })
      .fill('95000')
    await popup.getByRole('button', { name: 'Confirm cash received' }).click()
    await expect(
      popup.getByText('Write a reason for the difference.', { exact: true }),
    ).toBeVisible()
    await popup
      .getByRole('textbox', { name: /Reason/ })
      .fill('Cash recounted together; 1,000 XAF short.')
    await capture('receive-difference')
    await popup.getByRole('button', { name: 'Confirm cash received' }).click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: 'Receipt recorded' }),
    ).toBeVisible()
    await capture('handover-difference-slip')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Done', exact: true })
      .click()
    await page
      .getByRole('row')
      .filter({ hasText: 'Marie Tchoumi' })
      .getByRole('button', { name: 'Receive cash', exact: true })
      .click()
    popup = page.getByRole('dialog')
    await popup
      .getByRole('textbox', { name: 'Cash actually received' })
      .fill('185000')
    await capture('receive-matched')
    await popup
      .getByRole('button', { name: 'Confirm cash received' })
      .dblclick()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: 'Receipt recorded' }),
    ).toBeVisible()
    await capture('handover-matched-slip')
    await page.evaluate(() => {
      window.print = () => window.dispatchEvent(new Event('afterprint'))
    })
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Print receipt', exact: true })
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()

    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Done', exact: true })
      .click()
    await nav('Shift reports')
    await capture('shift-reports')
    await page
      .getByRole('row')
      .filter({ hasText: /2.*1.*281,000/ })
      .getByRole('button')
      .first()
      .click()
    popup = page.getByRole('dialog')
    await capture('shift-reports-day')
    await popup
      .getByRole('row')
      .filter({ hasText: 'Esther Nkem' })
      .getByRole('button', { name: 'Open report' })
      .click()
    await expect(
      page.getByRole('dialog').getByText('Paracetamol 500 mg', { exact: true }),
    ).toBeVisible()
    await capture('pharmacy-shift')
    await page.keyboard.press('Escape')
    await page
      .getByRole('dialog')
      .getByRole('row')
      .filter({ hasText: 'Marie Tchoumi' })
      .getByRole('button', { name: 'Open', exact: true })
      .click()
    await capture('cashier-shift')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Correct received cash' })
      .click()
    popup = page.getByRole('dialog')
    await popup
      .getByRole('textbox', { name: 'Cash actually received' })
      .fill('184500')
    await popup
      .getByRole('textbox', { name: /Reason/ })
      .fill('Recount identified a 500 XAF difference.')
    await capture('handover-correction')
    await popup.getByRole('button', { name: 'Save correction' }).click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: 'Receipt recorded' }),
    ).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Done', exact: true })
      .click()
    await page.keyboard.press('Escape')
    await nav('Day reports')
    await expect(
      page.getByText('353,000 XAF', { exact: true }).first(),
    ).toBeVisible()
    await capture('day-reports')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export to Excel' }).click()
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/)
    await page.getByRole('radio', { name: 'Month', exact: true }).click()
    await capture('month-reports')
    await nav('Debts')
    await page.getByRole('button', { name: /Daniel Meka/ }).click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('button', { name: /Pay|Receive|Refund/ }),
    ).toHaveCount(0)
    await capture('debt-detail')
    await page.keyboard.press('Escape')
    await capture('debts')
    await nav('To check')
    await page.getByRole('button', { name: 'Open record', exact: true }).click()
    await expect(page.getByRole('dialog').getByText('5,000 XAF')).toBeVisible()
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Mark checked' }),
    ).toHaveCount(0)
    await capture('issue-review')
    await page.keyboard.press('Escape')
    await capture('to-check')
    await nav('Home')
    await page.getByRole('button', { name: /Missing prices/ }).click()
    await page.getByRole('button', { name: 'Set price' }).click()
    popup = page.getByRole('dialog')
    await popup.getByRole('textbox', { name: /Price for one/ }).fill('350')
    await expect(popup.getByText(/700 XAF/)).toBeVisible()
    await capture('missing-price')
    await popup.getByRole('button', { name: 'Save price' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await nav('Staff')
    await capture('staff')
    await page.getByRole('textbox', { name: 'Find staff' }).fill('Marie')
    await expect(
      page.getByRole('row').filter({ hasText: 'Paul Njoya' }),
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await capture('staff-edit')
    await page.keyboard.press('Escape')
    await page
      .getByRole('button', { name: 'Add staff member', exact: true })
      .first()
      .click()
    await capture('staff-add')
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: 'Full name' })
      .fill('Lydia Mbu')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Cashier', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Ask.*director/i })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('staff_requests')
              .select('id')
              .eq('clinic_id', hosp.clinicId)
              .eq('full_name', 'Lydia Mbu')
          ).data?.length,
      )
      .toBe(1)
    await nav('Computers')
    await capture('computers')
    await page
      .getByRole('row')
      .filter({ hasText: 'Pharmacy 2' })
      .getByRole('button', { name: 'Change' })
      .click()
    await capture('computer-change')
    await page
      .getByRole('dialog')
      .getByRole('textbox', { name: 'Name of this computer' })
      .fill('Pharmacy Annex')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Save changes' })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('devices')
              .select('label')
              .eq('id', stalePharmacy)
              .single()
          ).data?.label,
      )
      .toBe('Pharmacy Annex')
    const paymentCount = await admin
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('clinic_id', hosp.clinicId)
    await page.getByRole('button', { name: 'Test scanner' }).click()
    await dispatchPageScan(page, { code: '5901234123457' })
    await expect(
      page.getByRole('dialog').getByText(/Paracetamol/),
    ).toBeVisible()
    await capture('scanner-test')
    await page.keyboard.press('Escape')
    expect(
      (
        await admin
          .from('payments')
          .select('id', { count: 'exact', head: true })
          .eq('clinic_id', hosp.clinicId)
      ).count,
    ).toBe(paymentCount.count)
    for (const name of ['Prices', 'Services and drugs', 'Hospital']) {
      await nav(name)
      await capture(`administration-${name.replaceAll(' ', '-').toLowerCase()}`)
    }
    await nav('Live')
    for (const [width, height] of [
      [1366, 768],
      [1920, 1080],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: width!, height: height! })
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(1)
      await capture(`live-en-${width}`)
    }
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.getByRole('button', { name: /Alice Nfor/ }).click()
    await page
      .getByRole('radio', { name: 'Fran\u00e7ais', exact: true })
      .click()
    await page.keyboard.press('Escape')
    const french = JSON.parse(
      readFileSync(
        new URL('../../src/i18n/fr/common.json', import.meta.url),
        'utf8',
      ),
    ) as { menu: Record<string, string> }
    for (const [key, route] of [
      ['dayReports', 'day-reports'],
      ['shiftReports', 'shift-reports'],
      ['debts', 'debts'],
      ['toCheck', 'to-check'],
      ['staff', 'staff'],
      ['computers', 'computers'],
      ['prices', 'prices'],
      ['servicesAndDrugs', 'services'],
      ['hospital', 'hospital'],
    ]) {
      await nav(french.menu[key!]!)
      await capture(`${route}-fr-1600`)
      await expect(
        page.getByText(/office\.[a-zA-Z]|reports:|settings:/),
      ).toHaveCount(0)
    }
    await nav(french.menu.live!)
    await capture('live-fr-1600')
    await context.setOffline(true)
    await expect(page.getByRole('button', { name: /Cashier 1/ })).toBeVisible()
    await capture('live-fr-offline')
    await context.setOffline(false)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('cash_handovers')
              .select('id')
              .eq('closing_id', closing)
          ).data?.length,
      )
      .toBe(2)
    const history = (
      await admin
        .from('cash_handovers')
        .select('amount_received,corrects_handover_id')
        .eq('closing_id', closing)
    ).data!
    expect(
      history.some(
        (row) =>
          row.amount_received === 185000 && row.corrects_handover_id === null,
      ),
    ).toBe(true)
    expect(
      history.some(
        (row) =>
          row.amount_received === 184500 && row.corrects_handover_id !== null,
      ),
    ).toBe(true)
    expect(
      (
        await admin
          .from('cash_closings')
          .select('counted_cash')
          .eq('id', closing)
          .single()
      ).data?.counted_cash,
    ).toBe(185000)
    expect(errors).toEqual([])
  } finally {
    await context.close()
    await deleteE2eHospital(code)
  }
})
