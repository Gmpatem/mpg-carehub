import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  dispatchPageScan,
  makeE2eAdminClient,
} from './helpers/supabaseE2e.js'

test('Accountant reviews stock, uses catalogue dialogs and shared office routes without taking patient payments', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const code = `accountant-${randomUUID().slice(0, 8)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Cedar Test Hospital',
    shortName: 'Cedar Hospital',
    staffSpecs: [
      {
        username: 'accountant1',
        full_name: 'Test Accountant',
        roles: ['accountant'],
        must_change_password: false,
      },
      {
        username: 'reviewadmin',
        full_name: 'Test Director',
        roles: ['admin'],
        must_change_password: false,
      },
      {
        username: 'store1',
        full_name: 'Test Storekeeper',
        roles: ['storekeeper'],
        must_change_password: false,
      },
    ],
  })
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    reducedMotion: 'reduce',
    timezoneId: 'Africa/Douala',
  })
  try {
    const admin = makeE2eAdminClient()
    const accountant = hosp.staff.find((s) => s.username === 'accountant1')!
    const store = hosp.staff.find((s) => s.username === 'store1')!.staffId
    const base = { clinic_id: hosp.clinicId, created_by: store, seq: 1 }
    const product = randomUUID(),
      unit = randomUUID(),
      pack = randomUUID(),
      batch = randomUUID(),
      device = randomUUID()
    const count = randomUUID(),
      removal = randomUUID(),
      ownDelivery = randomUUID(),
      gift = randomUUID()
    const now = new Date().toISOString(),
      date = now.slice(0, 10)
    const put = async (table: string, rows: object | object[]) => {
      const { error } = await admin.from(table).insert(rows)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
    await put('devices', {
      ...base,
      id: device,
      label: 'Store Review',
      department: 'store',
      device_number: 77,
      last_seen: now,
    })
    await put('products', {
      ...base,
      id: product,
      name: 'Review medicine',
      strength: '500 mg',
      form: 'capsule',
      smallest_unit_name: 'capsule',
      category: 'medicine',
      low_stock_level: 50,
      active: true,
    })
    await put('product_units', [
      {
        ...base,
        id: unit,
        product_id: product,
        name: 'capsule',
        size: 1,
        selling_price: 150,
        active: true,
      },
      {
        ...base,
        id: pack,
        product_id: product,
        name: 'box',
        size: 100,
        selling_price: 15000,
        active: true,
      },
    ])
    await put('batches', {
      ...base,
      id: batch,
      product_id: product,
      batch_number: 'REVIEW-01',
      expiry_date: '2029-06-30',
      unit_cost: 100,
      cost_unit_size: 1,
      cost_unit_name: 'capsule',
    })
    await put('stock_levels', {
      ...base,
      id: randomUUID(),
      product_id: product,
      batch_id: batch,
      location: 'store',
      quantity: 18,
    })
    await put('stock_documents', [
      {
        ...base,
        id: count,
        kind: 'count',
        location: 'store',
        doc_date: date,
        created_at: now,
        device_id: device,
      },
      {
        ...base,
        id: removal,
        kind: 'removed',
        location: 'store',
        reason: 'damaged',
        doc_date: date,
        created_at: now,
        device_id: device,
      },
      {
        ...base,
        created_by: accountant.staffId,
        id: ownDelivery,
        kind: 'delivery',
        location: 'store',
        supplier: 'Own operation',
        doc_date: date,
        created_at: now,
        device_id: device,
      },
      {
        ...base,
        id: gift,
        kind: 'given',
        location: 'store',
        department: 'emergency',
        taken_by: 'Test Ward',
        doc_date: date,
        created_at: now,
        device_id: device,
      },
    ])
    await put('stock_movements', [
      {
        ...base,
        id: randomUUID(),
        document_id: count,
        product_id: product,
        batch_id: batch,
        location: 'store',
        quantity: -2,
        kind: 'count',
        created_at: now,
      },
      {
        ...base,
        id: randomUUID(),
        document_id: removal,
        product_id: product,
        batch_id: batch,
        location: 'store',
        quantity: -3,
        kind: 'removed',
        reason: 'damaged',
        created_at: now,
      },
      {
        ...base,
        created_by: accountant.staffId,
        id: randomUUID(),
        document_id: ownDelivery,
        product_id: product,
        batch_id: batch,
        location: 'store',
        quantity: 20,
        kind: 'delivery',
        created_at: now,
      },
      {
        ...base,
        id: randomUUID(),
        document_id: gift,
        product_id: product,
        batch_id: batch,
        location: 'store',
        quantity: -4,
        kind: 'given',
        created_at: now,
      },
    ])
    await put('stock_count_lines', {
      ...base,
      id: randomUUID(),
      document_id: count,
      product_id: product,
      batch_id: batch,
      location: 'store',
      expected_quantity: 20,
      first_counted_quantity: 18,
      counted_quantity: 18,
      reason: 'not_known',
      self_counted: false,
      created_at: now,
    })
    const patient = randomUUID(),
      visit = randomUUID(),
      billItem = randomUUID()
    await put('patients', {
      ...base,
      id: patient,
      patient_number: 'P-REVIEW',
      full_name: 'Test Review Patient',
      sex: 'female',
      is_unknown_patient: false,
    })
    await put('visits', {
      ...base,
      id: visit,
      patient_id: patient,
      visit_number: 'B-REVIEW',
      opened_at: now,
    })
    await put('bill_items', {
      ...base,
      id: billItem,
      visit_id: visit,
      kind: 'product',
      product_id: product,
      name: 'Review medicine',
      unit_name: 'capsule',
      unit_size: 1,
      quantity: 1,
      unit_price: 150,
      amount: 150,
      given_at: now,
      created_at: now,
    })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await completeBrowserOnboarding(page, {
      code,
      username: accountant.username,
      password: accountant.password,
      pin: '1234',
      computerName: 'Office Review',
    })
    const output = process.env.PICTURES
      ? 'docs/review/accountant-workspace'
      : 'test-results/accountant-workspace'
    mkdirSync(output, { recursive: true })
    const capture = async (name: string, target = page) => {
      await expect(target.locator('[data-slot="loading-rows"]')).toHaveCount(0)
      const dismiss = target
        .locator('[data-slot="toast"]')
        .getByRole('button', { name: /^(Close|Fermer)$/ })
      if (!(await target.getByRole('listbox').count()))
        while (await dismiss.count()) await dismiss.first().click()
      await target.evaluate(() => document.fonts.ready)
      await target.screenshot({ path: `${output}/${name}.png` })
    }
    const nav = async (name: string, group?: string) => {
      const menu = page.getByRole('navigation')
      const link = menu.getByRole('link', {
        name: new RegExp(`^${name}(?:\\s*\\d+)?$`),
      })
      if (!(await link.count()) && group)
        await menu.getByRole('button', { name: group, exact: true }).click()
      const started = performance.now()
      await link.click()
      return started
    }
    await expect(
      page.getByRole('heading', { name: 'Stock operations to verify' }),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Inventory alerts' }),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Receive payment|Take payment/ }),
    ).toHaveCount(0)
    await capture('home')
    await page.getByRole('button', { name: 'Review stock checks' }).click()
    await expect(page.getByRole('tab', { name: 'Pending (3)' })).toBeVisible()
    await capture('stock-checks-pending')
    await page
      .getByRole('row')
      .filter({ hasText: 'Own operation' })
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    let dialog = page.getByRole('dialog')
    await expect(
      dialog.getByText('Another person must check this.'),
    ).toBeVisible()
    await expect(
      dialog.getByRole('button', { name: 'It is right', exact: true }),
    ).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page
      .getByRole('row')
      .filter({ hasText: 'Count with difference' })
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await expect(
      dialog.getByRole('cell', { name: '20', exact: true }),
    ).toBeVisible()
    await expect(
      dialog.getByRole('cell', { name: '18', exact: true }),
    ).toBeVisible()
    await capture('stock-check-review')
    await dialog
      .getByRole('button', { name: 'Something is wrong', exact: true })
      .click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog.getByText('Write what is wrong.')).toBeVisible()
    await dialog
      .getByRole('textbox', { name: 'Remark (required)' })
      .fill('Recount needed; quantity remains unchanged.')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('stock_checks')
              .select('verdict')
              .eq('target_id', count)
          ).data?.[0]?.verdict,
      )
      .toBe('problem')
    expect(
      (
        await admin
          .from('stock_levels')
          .select('quantity')
          .eq('product_id', product)
      ).data?.[0]?.quantity,
    ).toBe(18)
    await page.getByRole('tab', { name: 'Checked', exact: true }).click()
    await expect(
      page.getByRole('cell', { name: 'Test Accountant', exact: true }),
    ).toBeVisible()
    await capture('stock-checks-history')
    await page.getByRole('button', { name: 'View', exact: true }).click()
    await expect(
      page
        .getByRole('dialog')
        .getByText('Recount needed; quantity remains unchanged.'),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await nav('Stock', 'Stock and control')
    await expect(
      page.getByRole('tab', { name: 'Overview', exact: true }),
    ).toBeVisible()
    await capture('stock-overview')
    await page.getByRole('tab', { name: 'Monthly changes' }).click()
    await expect(
      page.getByRole('columnheader', { name: 'Expected' }),
    ).toBeVisible()
    await expect(
      page.getByRole('cell', { name: '20', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('cell', { name: 'Damaged', exact: true }),
    ).toBeVisible()
    await capture('stock-monthly')
    await page.getByRole('tab', { name: 'Department issues' }).click()
    await expect(
      page.getByRole('cell', { name: 'Emergency', exact: true }),
    ).toBeVisible()
    await capture('stock-departments')
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await expect(
      page.getByRole('heading', {
        name: 'Review medicine 500 mg',
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      page.getByText('REVIEW-01', { exact: false }).first(),
    ).toBeVisible()
    await capture('product-stock-history')
    await page.getByRole('button', { name: 'Edit product' }).click()
    await expect(
      page.getByRole('heading', { name: 'Packs and barcodes' }),
    ).toBeVisible()
    await capture('product-detail')
    await page.getByRole('button', { name: 'Edit product' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await capture('product-edit')
    await page.getByRole('dialog').getByLabel('Low below').fill('60')
    await page
      .getByRole('dialog')
      .getByLabel('Price for one', { exact: true })
      .fill('200')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Save', exact: true })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: 'Add barcode', exact: true }),
    ).toHaveCount(0)
    expect(
      (await admin.from('bill_items').select('unit_price').eq('id', billItem))
        .data?.[0]?.unit_price,
    ).toBe(150)
    await nav('Prices', 'Administration')
    await expect(page.getByLabel('Find a drug')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Enter counts', exact: true }),
    ).toHaveCount(0)
    await capture('prices')
    await nav('Services and drugs', 'Administration')
    await page.getByRole('button', { name: 'Add service', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await capture('service-add')
    await page
      .getByRole('dialog')
      .getByLabel('Name', { exact: true })
      .fill('Review procedure')
    await page
      .getByRole('dialog')
      .getByLabel('Price', { exact: true })
      .fill('2500')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Add service', exact: true })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('input[value="Review procedure"]')).toBeVisible()
    await capture('services')
    await page.getByRole('tab', { name: 'Drugs', exact: true }).click()
    await page.getByRole('button', { name: 'Add drug', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await capture('drug-add')
    await page
      .getByRole('dialog')
      .getByLabel('Name', { exact: true })
      .fill('Review added drug')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Add drug', exact: true })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByLabel('Find a drug').fill('Review added drug')
    await expect(
      page.getByRole('cell', { name: 'Review added drug', exact: true }),
    ).toBeVisible()
    await capture('drugs')
    await page.getByLabel('Find a drug').fill('Review medicine')
    await page
      .getByRole('checkbox', { name: 'Include Review medicine 500 mg' })
      .click()
    await expect(
      page.getByRole('dialog').getByRole('heading', {
        name: 'Review medicine 500 mg is still in stock',
      }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await nav('Hospital', 'Administration')
    await expect(page.getByRole('tab', { name: 'Name and look' })).toBeVisible()
    await capture('hospital-name')
    await page.getByRole('tab', { name: 'Rules' }).click()
    await expect(
      page.getByRole('radiogroup', {
        name: 'When an outpatient bill is not fully paid, the pharmacy',
      }),
    ).toBeVisible()
    await capture('hospital-rules')
    await page
      .getByRole('radio', { name: 'Waits for payment', exact: true })
      .click()
    await page.getByRole('tab', { name: 'Name and look' }).click()
    await page.getByRole('tab', { name: 'Rules', exact: true }).click()
    await expect(
      page.getByRole('radio', { name: 'Waits for payment', exact: true }),
    ).toBeChecked()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('clinics')
              .select('unpaid_dispensing')
              .eq('id', hosp.clinicId)
          ).data?.[0]?.unpaid_dispensing,
      )
      .toBe('block')
    await nav('Activity log', 'Stock and control')
    await expect(page.getByLabel('Date', { exact: true })).toBeVisible()
    await capture('activity-log')
    await page
      .getByRole('combobox', { name: 'About', exact: true })
      .fill('Test Review')
    await expect(
      page.getByRole('option', { name: /Test Review Patient/ }),
    ).toBeVisible()
    await capture('activity-search')
    await page.getByRole('option', { name: /Test Review Patient/ }).click()
    await expect(page.getByText('All dates', { exact: true })).toBeVisible()
    await expect(
      page.getByText('No activity found', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('cell', {
        name: 'Updated hospital settings',
        exact: true,
      }),
    ).toHaveCount(0)
    await capture('activity-history')
    const navigationTimings: { route: string; milliseconds: number }[] = []
    for (const route of [
      'Live',
      'Shift reports',
      'Day reports',
      'Debts',
      'To check',
      'Staff',
      'Computers',
    ]) {
      await page.evaluate(
        ({ linkName, heading }) => {
          const timingWindow = window as typeof window & {
            accountantNavigation?: Promise<number>
          }
          timingWindow.accountantNavigation = new Promise<number>(
            (resolve, reject) => {
              const onClick = (event: MouseEvent) => {
                const anchor = (event.target as Element | null)?.closest('a')
                if (!anchor?.textContent?.trim().startsWith(linkName)) return
                document.removeEventListener('click', onClick, true)
                const started = performance.now()
                const observer = new MutationObserver(check)
                const timeout = window.setTimeout(() => {
                  observer.disconnect()
                  reject(new Error('Navigation did not settle'))
                }, 3000)
                function check() {
                  const ready =
                    [...document.querySelectorAll('h1,h2')].some(
                      (node) => node.textContent?.trim() === heading,
                    ) && !document.querySelector('[data-slot="loading-rows"]')
                  if (ready) {
                    observer.disconnect()
                    clearTimeout(timeout)
                    resolve(performance.now() - started)
                  }
                }
                observer.observe(document.body, {
                  childList: true,
                  subtree: true,
                  characterData: true,
                })
              }
              document.addEventListener('click', onClick, true)
            },
          )
        },
        { linkName: route, heading: route === 'To check' ? 'Issues' : route },
      )
      await nav(
        route,
        ['Staff', 'Computers'].includes(route)
          ? 'Administration'
          : route === 'To check'
            ? 'Stock and control'
            : 'Cash and money',
      )
      await expect(
        page
          .getByRole('heading', {
            name: route === 'To check' ? 'Issues' : route,
            exact: true,
          })
          .first(),
      ).toBeVisible()
      await expect(page.locator('[data-slot="loading-rows"]')).toHaveCount(0)
      navigationTimings.push({
        route,
        milliseconds: Math.round(
          await page.evaluate(
            () =>
              (
                window as typeof window & {
                  accountantNavigation?: Promise<number>
                }
              ).accountantNavigation!,
          ),
        ),
      })
      await capture(`shared-${route.toLowerCase().replaceAll(' ', '-')}`)
    }
    writeFileSync(
      `${output}/navigation-timings.json`,
      JSON.stringify(navigationTimings, null, 2) + '\n',
    )
    await nav('Home')
    await context.setOffline(true)
    await expect(
      page.getByRole('heading', { name: 'Stock operations to verify' }),
    ).toBeVisible()
    await nav('Stock', 'Stock and control')
    await expect(
      page.getByRole('tab', { name: 'Overview', exact: true }),
    ).toBeVisible()
    await capture('offline-stock')
    await context.setOffline(false)
    await page.getByRole('button', { name: /Test Accountant/ }).click()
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
    await nav(french.menu.home!)
    await expect(page.locator('[data-slot="office-dashboard"]')).toBeVisible()
    await capture('home-fr')
    await nav(french.menu.stockReport!, french.menu.groupStockAndControl!)
    await capture('stock-fr')
    await nav(french.menu.hospital!, french.menu.groupAdmin!)
    const settingsFr = JSON.parse(
      readFileSync(
        new URL('../../src/i18n/fr/settings.json', import.meta.url),
        'utf8',
      ),
    ) as { hospital: Record<string, string> }
    await page
      .getByRole('tab', { name: settingsFr.hospital.rulesHeading! })
      .click()
    await capture('hospital-rules-fr')
    await expect(
      page.getByText(/accountant\.[a-zA-Z]|reports:|settings:|inventory:/),
    ).toHaveCount(0)
    const adminContext = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      reducedMotion: 'reduce',
    })
    try {
      const director = hosp.staff.find(
        (person) => person.username === 'reviewadmin',
      )!
      const adminPage = await adminContext.newPage()
      await completeBrowserOnboarding(adminPage, {
        code,
        username: director.username,
        password: director.password,
        pin: '1234',
        computerName: 'Director Review',
      })
      const adminMenu = adminPage.getByRole('navigation')
      if (
        !(await adminMenu
          .getByRole('link', { name: 'Prices', exact: true })
          .count())
      )
        await adminMenu
          .getByRole('button', { name: 'Administration', exact: true })
          .click()
      await adminMenu.getByRole('link', { name: 'Prices', exact: true }).click()
      await adminPage.getByLabel('Find a drug').fill('Review medicine')
      await adminPage.getByRole('button', { name: /^Review medicine/ }).click()
      await adminPage
        .getByRole('button', { name: 'Add barcode', exact: true })
        .click()
      await expect(adminPage.getByRole('dialog')).toBeVisible()
      await capture('barcode-add-authorized', adminPage)
      await dispatchPageScan(adminPage, { code: '5901234123457' })
      await expect(
        adminPage.getByRole('dialog').getByLabel('Barcode', { exact: true }),
      ).toHaveValue('05901234123457')
      await adminPage
        .getByRole('dialog')
        .getByRole('button', { name: 'Add barcode', exact: true })
        .click()
      await expect(adminPage.getByRole('dialog')).toHaveCount(0)
      await expect
        .poll(
          async () =>
            (
              await admin
                .from('product_barcodes')
                .select('code')
                .eq('product_id', product)
            ).data?.[0]?.code,
        )
        .toBe('05901234123457')
    } finally {
      await adminContext.close()
    }
    expect(errors).toEqual([])
  } finally {
    await context.close()
    await deleteE2eHospital(code)
  }
})
