import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  openSettings,
  chooseLanguage,
} from './helpers/supabaseE2e.js'

const output = process.env.PICTURES
  ? 'docs/review/director-workspace'
  : 'test-results/director-workspace'
async function capture(page: Page, name: string, maskPassword = false) {
  mkdirSync(output, { recursive: true })
  await expect(page.locator('[data-slot="loading-rows"]')).toHaveCount(0)
  const toasts = page
    .locator('[data-slot="toast"]')
    .getByRole('button', { name: /^(Close|Fermer)$/ })
  if (await page.getByRole('dialog').count())
    await expect(toasts).toHaveCount(0, { timeout: 7000 })
  else while (await toasts.count()) await toasts.first().click()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({
    path: `${output}/${name}.png`,
    mask: maskPassword
      ? [page.getByRole('dialog').locator('span.tabular-nums')]
      : [],
  })
}
async function nav(page: Page, name: string, group?: string) {
  const menu = page.getByRole('navigation')
  const link = menu.getByRole('link', {
    name: new RegExp(`^${name}(?:\\s*\\d+)?$`),
  })
  if (!(await link.count()) && group)
    await menu.getByRole('button', { name: group, exact: true }).click()
  await link.click()
}

test('Director decisions use real approvals, preserve historical amounts and review issues without changing stock', async ({
  browser,
}) => {
  test.setTimeout(240000)
  const hosp = await createE2eHospital({
    code: `director-${randomUUID().slice(0, 8)}`,
    name: 'Cedar Director Test Hospital',
    shortName: 'Cedar Hospital',
    staffSpecs: [
      {
        username: 'director',
        full_name: 'Test Director',
        roles: ['admin'],
        must_change_password: false,
      },
      {
        username: 'accountant',
        full_name: 'Test Accountant',
        roles: ['accountant'],
        must_change_password: false,
      },
      {
        username: 'cashier',
        full_name: 'Test Cashier',
        roles: ['cashier'],
        must_change_password: false,
      },
      {
        username: 'keepworker',
        full_name: 'Keep Test Worker',
        roles: ['storekeeper'],
        must_change_password: false,
      },
      {
        username: 'undoworker',
        full_name: 'Undo Test Worker',
        roles: ['cashier'],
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
    const admin = makeE2eAdminClient(),
      director = hosp.staff[0]!,
      accountant = hosp.staff[1]!,
      cashier = hosp.staff[2]!
    const now = new Date().toISOString(),
      old = new Date(Date.now() - 4 * 86400000).toISOString()
    const base = {
      clinic_id: hosp.clinicId,
      created_by: accountant.staffId,
      created_at: now,
      seq: 1,
    }
    const put = async (table: string, rows: object | object[]) => {
      const { error } = await admin.from(table).insert(rows)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
    const services = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await put(
      'services',
      services.map((id, i) => ({
        ...base,
        id,
        name: `Review service ${i + 1}`,
        category: 'consultation',
        price: 3000 + i * 1000,
        active: true,
      })),
    )
    const lists = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ]
    await put(
      'price_lists',
      lists.map((id, i) => ({
        ...base,
        id,
        kind: i === 4 ? 'cash_receiver' : 'prices',
        status: 'waiting',
        note: [
          'Meeting prices',
          'Refuse these prices',
          'Old own list',
          'Take back list',
          'Cash handover configuration',
        ][i],
        entered_by: i === 2 || i === 3 ? director.staffId : accountant.staffId,
        entered_at:
          i === 2 ? old : new Date(Date.parse(now) - i * 1000).toISOString(),
        server_entered_at:
          i === 2 ? old : new Date(Date.parse(now) - i * 1000).toISOString(),
        items:
          i === 4
            ? [
                {
                  target_type: 'cash_receiver',
                  target_id: null,
                  old_value: { enabled: true, receiver: 'accountant' },
                  new_value: { enabled: true, receiver: 'both' },
                },
              ]
            : [
                {
                  target_type: 'service',
                  target_id: services[i],
                  name: `Review service ${i + 1}`,
                  old_price: 3000 + i * 1000,
                  new_price: 3500 + i * 1000,
                },
              ],
      })),
    )
    const requests = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await put(
      'staff_requests',
      requests.map((id, i) => ({
        ...base,
        id,
        action: 'add',
        full_name: [
          'Approve Test Worker',
          'Refuse Test Worker',
          'Keep Test Worker',
          'Undo Test Worker',
        ][i],
        username: ['approveworker', 'refuseworker', 'keepworker', 'undoworker'][
          i
        ],
        roles: [i === 2 ? 'storekeeper' : 'cashier'],
        status: i < 2 ? 'waiting' : 'approved_away',
        asked_by: accountant.staffId,
        asked_at: new Date(Date.parse(now) - (4 - i) * 1000).toISOString(),
        decided_by: i < 2 ? null : accountant.staffId,
        decided_at: i < 2 ? null : now,
        target_staff_id: i < 2 ? null : hosp.staff[i + 1]!.staffId,
      })),
    )
    const product = randomUUID(),
      batch = randomUUID(),
      device = randomUUID(),
      visit = randomUUID(),
      billItem = randomUUID()
    await put('products', {
      ...base,
      id: product,
      name: 'Review saline',
      form: 'bottle',
      category: 'medicine',
      smallest_unit_name: 'bottle',
      low_stock_level: 20,
      active: true,
    })
    await put('batches', {
      ...base,
      id: batch,
      product_id: product,
      batch_number: 'REVIEW',
      expiry_date: '2029-06-30',
      unit_cost: 100,
    })
    await put('stock_levels', {
      ...base,
      id: randomUUID(),
      product_id: product,
      batch_id: batch,
      location: 'pharmacy',
      quantity: -4,
    })
    await put('devices', {
      ...base,
      id: device,
      label: 'Cashier Review',
      department: 'cashier',
      device_number: 77,
      last_seen: now,
    })
    await put('visits', {
      ...base,
      id: visit,
      visit_number: 'V-10001',
      patient_id: null,
      is_walk_in: true,
      buyer_name: 'Review buyer',
      opened_at: now,
      is_emergency: false,
    })
    await put('bill_items', {
      ...base,
      id: billItem,
      visit_id: visit,
      kind: 'service',
      service_id: services[0],
      name: 'Historical consultation',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 3000,
      amount: 3000,
      given_at: now,
    })
    await put('payments', {
      ...base,
      id: randomUUID(),
      visit_id: visit,
      receipt_number: 'C77-00001',
      kind: 'payment',
      method: 'cash',
      amount: 3000,
      device_id: device,
      created_by: cashier.staffId,
      taken_at: now,
    })
    const issue = randomUUID()
    await put('issues', {
      ...base,
      id: issue,
      kind: 'stock_below_zero',
      record_id: product,
      details: {
        product_id: product,
        location: 'pharmacy',
        given: 10,
        had: 6,
        balance: -4,
      },
      resolved_at: null,
      resolved_by: null,
    })
    const page = await context.newPage(),
      errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await completeBrowserOnboarding(page, {
      code: hosp.code,
      username: director.username,
      password: director.password,
      pin: '1234',
      computerName: 'Director Review',
    })
    await nav(page, 'Home')
    const home = page.locator('[data-slot="office-executive"]')
    await expect(home).toBeVisible()
    await expect(
      home.getByText('3,000 XAF', { exact: true }).first(),
    ).toBeVisible()
    await expect(
      page.getByRole('navigation').getByRole('link', { name: /^To receive/ }),
    ).toHaveCount(0)
    await expect(
      home.getByRole('button', { name: /Take payment|Refund|Dispense/ }),
    ).toHaveCount(0)
    await capture(page, 'home-en')
    // Dashboard reviews do not navigate away; the recorded bill price remains unchanged.
    await home
      .getByText('Pending price approval', { exact: true })
      .first()
      .locator('../..')
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    let dialog = page.getByRole('dialog')
    await expect(dialog.getByText('3,500 XAF', { exact: true })).toBeVisible()
    await capture(page, 'price-review')
    await dialog
      .getByRole('button', { name: 'Confirm prices', exact: true })
      .click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('price_lists')
              .select('status')
              .eq('id', lists[0])
              .single()
          ).data?.status,
      )
      .toBe('confirmed')
    expect(
      (
        await admin
          .from('bill_items')
          .select('unit_price,amount')
          .eq('id', billItem)
          .single()
      ).data,
    ).toEqual({ unit_price: 3000, amount: 3000 })
    // Required refusal reason and shared history.
    await openSettings(page, 'Prices')
    await page.getByRole('tab', { name: 'Price lists', exact: true }).click()
    await capture(page, 'price-lists-waiting')
    await page
      .getByRole('row')
      .filter({ hasText: 'Refuse these prices' })
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Refuse', exact: true }).click()
    await dialog.getByRole('button', { name: 'Refuse', exact: true }).click()
    await expect(
      dialog.getByText('Write a reason.', { exact: true }),
    ).toBeVisible()
    await dialog
      .getByLabel('Reason for refusing')
      .fill('Confirm the agreed amount first.')
    await capture(page, 'price-refusal')
    await dialog.getByRole('button', { name: 'Refuse', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page
      .getByRole('row')
      .filter({ hasText: 'Old own list' })
      .getByRole('button', { name: 'View list', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await expect(
      dialog.getByRole('button', { name: 'Confirm', exact: true }),
    ).toHaveCount(0)
    await capture(page, 'own-list-three-days')
    await dialog
      .getByRole('button', { name: 'Let them count', exact: true })
      .click()
    await expect(dialog).toHaveCount(0)
    await page
      .getByRole('row')
      .filter({ hasText: 'Take back list' })
      .getByRole('button', { name: 'View list', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Take back', exact: true })
      .click()
    await page.getByRole('tab', { name: 'History', exact: true }).click()
    await capture(page, 'price-history')
    await expect(
      page
        .getByRole('row')
        .filter({ hasText: 'Refuse these prices' })
        .getByText('Refused', { exact: true }),
    ).toBeVisible()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('price_lists')
              .select('status')
              .eq('id', lists[2])
              .single()
          ).data?.status,
      )
      .toBe('unconfirmed')
    await nav(page, 'Home')
    await home
      .getByText('Cash handover setting', { exact: true })
      .locator('../..')
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await expect(
      dialog.getByText('On · Accountant', { exact: true }),
    ).toBeVisible()
    await expect(dialog.getByText('On · Both', { exact: true })).toBeVisible()
    await capture(page, 'cash-receiver-review')
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('clinics')
              .select('cash_handover_receiver')
              .eq('id', hosp.clinicId)
              .single()
          ).data?.cash_handover_receiver,
      )
      .toBe('both')
    // The same request component is used from Home and Staff.
    await home
      .getByText(/Add Approve Test Worker/)
      .locator('../..')
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await capture(page, 'staff-request-review')
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await openSettings(page, 'Staff')
    await page.getByRole('tab', { name: 'Requests', exact: true }).click()
    await capture(page, 'staff-requests')
    await page
      .getByRole('row')
      .filter({ hasText: 'Refuse Test Worker' })
      .getByRole('button', { name: 'Review request', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Refuse', exact: true })
      .click()
    await page
      .getByRole('row')
      .filter({ hasText: 'Keep Test Worker' })
      .getByRole('button', { name: 'Review decision', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await capture(page, 'staff-keep-undo')
    await dialog.getByRole('button', { name: 'Keep', exact: true }).click()
    await page
      .getByRole('row')
      .filter({ hasText: 'Undo Test Worker' })
      .getByRole('button', { name: 'Review decision', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Undo', exact: true })
      .click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('staff')
              .select('active')
              .eq('id', hosp.staff[4]!.staffId)
              .single()
          ).data?.active,
      )
      .toBe(false)
    await expect
      .poll(async () =>
        (
          await admin
            .from('staff_requests')
            .select('status')
            .in('id', requests)
            .order('full_name')
        ).data?.map((row) => row.status),
      )
      .toEqual(['approved', 'kept', 'refused', 'undone'])
    // Review and reopen only change issue status.
    await nav(page, 'To check', 'Control')
    await page
      .getByRole('button', { name: 'Review issue', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await capture(page, 'stock-issue-review')
    await dialog
      .getByRole('button', { name: 'Mark checked', exact: true })
      .click()
    await page.getByRole('tab', { name: /^Checked/ }).click()
    await capture(page, 'issues-history')
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('issues')
              .select('resolved_by')
              .eq('id', issue)
              .single()
          ).data?.resolved_by,
      )
      .toBe(director.staffId)
    expect(
      (
        await admin
          .from('stock_levels')
          .select('quantity')
          .eq('product_id', product)
          .single()
      ).data?.quantity,
    ).toBe(-4)
    expect(
      (
        await admin
          .from('payments')
          .select('amount')
          .eq('visit_id', visit)
          .single()
      ).data?.amount,
    ).toBe(3000)
    await page.getByRole('button', { name: 'Open again', exact: true }).click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('issues')
              .select('resolved_at')
              .eq('id', issue)
              .single()
          ).data?.resolved_at,
      )
      .toBeNull()
    for (const [name, group] of [
      ['Live', undefined],
      ['Shift reports', 'Cash and money'],
      ['Day reports', undefined],
      ['Debts', undefined],
      ['Stock', 'Control'],
      ['Stock checks', undefined],
      ['Activity log', undefined],
      ['Computers', 'Administration'],
      ['Hospital', undefined],
    ] as const) {
      await nav(page, name, group)
      await expect(page.locator('[data-slot="loading-rows"]')).toHaveCount(0)
    }
    await nav(page, 'Home')
    await chooseLanguage(page, 'Français')
    await capture(page, 'home-fr')
    await expect(page.getByText(/Bienvenue, Test Director/)).toBeVisible()
    await context.setOffline(true)
    await expect(home.getByText(/Hors connexion/)).toBeVisible()
    await capture(page, 'home-fr-offline')
    await context.setOffline(false)
    expect(errors).toEqual([])
  } finally {
    await context.close()
    await deleteE2eHospital(hosp.code)
  }
})

test("Director manages staff accounts and confirms an own multi-line list with another person's PIN", async ({
  browser,
}) => {
  test.setTimeout(240000)
  const hosp = await createE2eHospital({
    code: `director-admin-${randomUUID().slice(0, 8)}`,
    name: 'Cedar Administration Test',
    shortName: 'Cedar Hospital',
    staffSpecs: [
      {
        username: 'director',
        full_name: 'Test Director',
        roles: ['admin'],
        must_change_password: false,
      },
      {
        username: 'accountant',
        full_name: 'Test Accountant',
        roles: ['accountant'],
        must_change_password: false,
      },
    ],
  })
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    reducedMotion: 'reduce',
    timezoneId: 'Africa/Douala',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  try {
    const admin = makeE2eAdminClient(),
      director = hosp.staff[0]!,
      accountant = hosp.staff[1]!
    const services = [randomUUID(), randomUUID()]
    const { error } = await admin.from('services').insert(
      services.map((id, i) => ({
        id,
        clinic_id: hosp.clinicId,
        created_by: director.staffId,
        seq: 1,
        name: `PIN review ${i + 1}`,
        category: 'consultation',
        price: 3000 + i * 1000,
        active: true,
      })),
    )
    if (error) throw error
    const page = await context.newPage(),
      errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    // Both people establish their own authenticated sessions and local PINs on this computer.
    await completeBrowserOnboarding(page, {
      code: hosp.code,
      username: accountant.username,
      password: accountant.password,
      pin: '5678',
      computerName: 'Office Review',
    })
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page
      .getByRole('button', { name: 'Someone else', exact: true })
      .click()
    await page.getByLabel('Username').fill(director.username)
    await page.getByLabel('Password', { exact: true }).fill(director.password)
    await page.getByRole('button', { name: /^Log in/ }).click()
    await expect(
      page.getByRole('heading', { name: 'Choose a PIN for this computer' }),
    ).toBeVisible()
    await page.locator('[data-slot="pin-field"] input').first().fill('1234')
    await page.locator('[data-slot="pin-field"] input').nth(1).fill('1234')
    await nav(page, 'Home')
    await expect(page.locator('[data-slot="office-executive"]')).toBeVisible()
    await page.evaluate(() => {
      const timing = window as typeof window & {
        directorStaffTime?: Promise<number>
      }
      timing.directorStaffTime = new Promise((resolve, reject) => {
        const clicked = (event: MouseEvent) => {
          if (
            !(event.target as Element | null)
              ?.closest('a')
              ?.textContent?.trim()
              .startsWith('Staff')
          )
            return
          document.removeEventListener('click', clicked, true)
          const start = performance.now()
          const observer = new MutationObserver(() => {
            if (
              [...document.querySelectorAll('h1,h2')].some(
                (node) => node.textContent?.trim() === 'Staff',
              ) &&
              !document.querySelector('[data-slot="loading-rows"]')
            ) {
              observer.disconnect()
              clearTimeout(timeout)
              resolve(performance.now() - start)
            }
          })
          const timeout = setTimeout(() => {
            observer.disconnect()
            reject(new Error('Staff navigation did not settle'))
          }, 3000)
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
          })
        }
        document.addEventListener('click', clicked, true)
      })
    })
    await openSettings(page, 'Staff')
    await expect(
      page.getByRole('row').filter({ hasText: 'Test Director' }),
    ).toBeVisible()
    const milliseconds = await page.evaluate(
      () =>
        (window as typeof window & { directorStaffTime: Promise<number> })
          .directorStaffTime,
    )
    mkdirSync(output, { recursive: true })
    writeFileSync(
      `${output}/navigation-timings.json`,
      JSON.stringify(
        {
          route: 'Staff',
          milliseconds: Math.round(milliseconds),
          limit: 300,
          fixture:
            'small synthetic hospital; click to header and local data completion',
        },
        null,
        2,
      ) + '\n',
    )
    await capture(page, 'staff-members')
    await page
      .getByRole('row')
      .filter({ hasText: 'Test Director' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Deactivate', exact: true })
      .click()
    let dialog = page.getByRole('dialog')
    await expect(
      dialog.getByRole('heading', {
        name: 'Test Director is the only Director',
      }),
    ).toBeVisible()
    await capture(page, 'last-director-guard')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page
      .getByRole('button', { name: 'Add staff member', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('Full name').fill('Created Test Staff')
    await dialog.getByLabel('Username').fill('createdstaff')
    await dialog.getByRole('button', { name: 'Cashier', exact: true }).click()
    await capture(page, 'add-staff')
    await dialog
      .getByRole('button', { name: 'Add staff member', exact: true })
      .click()
    await expect(
      dialog.getByRole('heading', { name: 'Created Test Staff is added' }),
    ).toBeVisible()
    await expect(dialog.locator('span.tabular-nums')).toHaveCount(1)
    await capture(page, 'one-time-password-masked', true)
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click()
    expect(
      await page.evaluate(async () =>
        (await navigator.clipboard.readText()).startsWith('createdstaff / '),
      ),
    ).toBe(true)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    const created = await admin
      .from('staff')
      .select('id')
      .eq('clinic_id', hosp.clinicId)
      .eq('username', 'createdstaff')
      .single()
    expect(created.data?.id).toBeTruthy()
    const staffId = created.data!.id
    await page
      .getByRole('row')
      .filter({ hasText: 'Created Test Staff' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await capture(page, 'edit-staff')
    await dialog.getByLabel('Full name').fill('Updated Test Staff')
    await dialog.getByRole('button', { name: 'Viewer', exact: true }).click()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('staff')
              .select('full_name,roles')
              .eq('id', staffId)
              .single()
          ).data,
      )
      .toEqual({
        full_name: 'Updated Test Staff',
        roles: ['cashier', 'viewer'],
      })
    await page
      .getByRole('row')
      .filter({ hasText: 'Updated Test Staff' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Reset password', exact: true })
      .click()
    await capture(page, 'reset-password')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Give a new password', exact: true })
      .click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: 'New password for Updated Test Staff' }),
    ).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await page
      .getByRole('row')
      .filter({ hasText: 'Updated Test Staff' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Deactivate', exact: true })
      .click()
    await capture(page, 'deactivate-staff')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Deactivate', exact: true })
      .click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('staff')
              .select('active')
              .eq('id', staffId)
              .single()
          ).data?.active,
      )
      .toBe(false)
    await page
      .getByRole('combobox', { name: 'Status', exact: true })
      .selectOption('deactivated')
    await expect(
      page.getByRole('row').filter({ hasText: 'Test Director' }),
    ).toHaveCount(0)
    await page
      .getByRole('row')
      .filter({ hasText: 'Updated Test Staff' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click()
    await capture(page, 'reactivate-staff')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Activate again', exact: true })
      .click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('heading', { name: 'New password for Updated Test Staff' }),
    ).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close', exact: true })
      .click()
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('staff')
              .select('active,must_change_password')
              .eq('id', staffId)
              .single()
          ).data,
      )
      .toEqual({ active: true, must_change_password: true })
    await page
      .getByRole('combobox', { name: 'Status', exact: true })
      .selectOption('all')
    await page
      .getByRole('textbox', { name: 'Find staff', exact: true })
      .fill('updated')
    await page
      .getByRole('combobox', { name: 'Roles', exact: true })
      .selectOption('viewer')
    await expect(
      page.getByRole('row').filter({ hasText: 'Updated Test Staff' }),
    ).toBeVisible()
    await openSettings(page, 'Prices')
    await page.getByRole('tab', { name: 'Price lists', exact: true }).click()
    await page
      .getByRole('button', { name: 'Enter new prices', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /PIN review 1/ }).click()
    await dialog.getByLabel('New price', { exact: true }).fill('3500')
    await dialog.getByRole('button', { name: 'Add line', exact: true }).click()
    await dialog.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: /PIN review 2/ }).click()
    await dialog.getByLabel('New price', { exact: true }).nth(1).fill('4500')
    await dialog
      .getByLabel('Note (optional)', { exact: true })
      .fill('New joint prices')
    await expect(
      dialog.getByText('Current price', { exact: true }),
    ).toHaveCount(2)
    await capture(page, 'enter-price-list')
    await dialog
      .getByRole('button', { name: 'Save price list', exact: true })
      .click()
    await expect(dialog).toHaveCount(0)
    await page
      .getByRole('row')
      .filter({ hasText: 'New joint prices' })
      .getByRole('button', { name: 'View list', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await expect(
      dialog.getByRole('button', { name: 'Let them count', exact: true }),
    ).toHaveCount(0)
    await expect(
      dialog.getByRole('button', { name: 'Confirm', exact: true }),
    ).toHaveCount(0)
    await capture(page, 'own-price-list')
    await dialog
      .getByRole('button', { name: 'Confirm here with a PIN', exact: true })
      .click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await expect(
      page.getByRole('option', { name: 'Test Director', exact: true }),
    ).toHaveCount(0)
    await page
      .getByRole('option', { name: 'Test Accountant', exact: true })
      .click()
    await dialog.getByLabel('PIN', { exact: true }).fill('0000')
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(
      dialog.getByText('Wrong PIN. 4 tries left.', { exact: true }),
    ).toBeVisible()
    await dialog.getByLabel('PIN', { exact: true }).fill('5678')
    await capture(page, 'second-person-pin')
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('price_lists')
              .select('status,decided_by')
              .eq('clinic_id', hosp.clinicId)
              .eq('note', 'New joint prices')
              .single()
          ).data,
      )
      .toEqual({ status: 'confirmed', decided_by: accountant.staffId })
    await expect
      .poll(async () =>
        (
          await admin
            .from('services')
            .select('price')
            .in('id', services)
            .order('name')
        ).data?.map((row) => row.price),
      )
      .toEqual([3500, 4500])
    await chooseLanguage(page, 'Français')
    await capture(page, 'price-lists-fr')
    await context.setOffline(true)
    await nav(page, 'Personnel', 'Administration')
    await expect(
      page.getByRole('button', { name: 'Ajouter un membre', exact: true }),
    ).toBeDisabled()
    await capture(page, 'staff-fr-offline')
    await context.setOffline(false)
    expect(errors).toEqual([])
  } finally {
    await context.close()
    await deleteE2eHospital(hosp.code)
  }
})

test('A single office person retains immediate price entry and conditional cash navigation without inventory modules', async ({
  browser,
}) => {
  test.setTimeout(90000)
  const hosp = await createE2eHospital({
    code: `director-solo-${randomUUID().slice(0, 8)}`,
    name: 'Cedar Solo Test',
    shortName: 'Cedar Hospital',
    modules: ['cashier', 'patients', 'reports', 'settings'],
    staffSpecs: [
      {
        username: 'director',
        full_name: 'Test Director',
        roles: ['admin'],
        must_change_password: false,
      },
    ],
  })
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    reducedMotion: 'reduce',
  })
  try {
    const admin = makeE2eAdminClient(),
      service = randomUUID()
    const { error } = await admin.from('services').insert({
      id: service,
      clinic_id: hosp.clinicId,
      name: 'Solo review',
      category: 'procedure',
      price: 1000,
      active: true,
      created_by: hosp.staff[0]!.staffId,
      seq: 1,
    })
    if (error) throw error
    const page = await context.newPage()
    await completeBrowserOnboarding(page, {
      code: hosp.code,
      username: 'director',
      password: hosp.staff[0]!.password,
      pin: '1234',
      computerName: 'Solo Office',
    })
    await nav(page, 'Home')
    await expect(
      page.getByRole('navigation').getByRole('link', { name: /^To receive/ }),
    ).toBeVisible()
    await expect(
      page
        .getByRole('navigation')
        .getByRole('link', { name: 'Stock', exact: true }),
    ).toHaveCount(0)
    await expect(
      page
        .locator('[data-slot="office-executive"]')
        .getByRole('button', { name: /Stock checks/ }),
    ).toHaveCount(0)
    await nav(page, 'Services and drugs', 'Administration')
    await page
      .getByRole('button', { name: 'Enter new prices', exact: true })
      .click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: /Solo review/ }).click()
    await dialog.getByLabel('New price', { exact: true }).fill('1500')
    await dialog
      .getByLabel('Note (optional)', { exact: true })
      .fill('Solo prices')
    await capture(page, 'solo-price-list')
    await dialog
      .getByRole('button', { name: 'Save and apply now', exact: true })
      .click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (
            await admin
              .from('price_lists')
              .select('status')
              .eq('clinic_id', hosp.clinicId)
              .eq('note', 'Solo prices')
              .single()
          ).data?.status,
      )
      .toBe('one_person')
    expect(
      (await admin.from('services').select('price').eq('id', service).single())
        .data?.price,
    ).toBe(1500)
  } finally {
    await context.close()
    await deleteE2eHospital(hosp.code)
  }
})
