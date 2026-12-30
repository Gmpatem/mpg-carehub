import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  type E2eHospitalResult,
  getE2eSupabaseConfig,
  makeE2eAdminClient,
  openSettings,
  registerPatientViaUi,
} from './helpers/supabaseE2e.js'

const person = (username: string, full_name: string, role: string) => ({
  username,
  full_name,
  roles: [role],
  must_change_password: false,
})

const STAFF = [
  person('director1', 'Helen Mbua', 'admin'),
  person('accountant1', 'Paul Mba', 'accountant'),
  person('treasurer1', 'Clarisse Nji', 'treasurer'),
  person('cashier1', 'Grace Ndi', 'cashier'),
  person('store1', 'Ruth Ndive', 'storekeeper'),
]

function passwordOf(hosp: E2eHospitalResult, username: string): string {
  return hosp.staff.find((s) => s.username === username)!.password
}

function staffIdOf(hosp: E2eHospitalResult, username: string): string {
  return hosp.staff.find((s) => s.username === username)!.staffId
}

async function start(page: Page, hosp: E2eHospitalResult, username: string) {
  await completeBrowserOnboarding(page, {
    code: hosp.code,
    username,
    password: passwordOf(hosp, username),
    pin: '1234',
    computerName: `Computer ${username}`,
  })
}

/** Another person on another computer, without a screen. */
async function signedIn(hosp: E2eHospitalResult, username: string) {
  const cfg = getE2eSupabaseConfig()
  const client = createClient(cfg.supabaseUrl, cfg.publishableKey, {
    auth: { persistSession: false },
  })
  const { data, error } = await client.auth.signInWithPassword({
    email: `${username}.${hosp.code}@${cfg.staffEmailDomain}`,
    password: passwordOf(hosp, username),
  })
  if (error) throw error
  return { client, token: data.session.access_token }
}

async function deviceFor(client: SupabaseClient, code: string) {
  const { data, error } = await client.rpc('register_device', {
    p_hospital_code: code,
    p_label: 'Other computer',
    p_department: 'office',
  })
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  return (row.device_id ?? row.id) as string
}

async function addServices(
  hosp: E2eHospitalResult,
  names: string[],
): Promise<string[]> {
  const rows = names.map((name, i) => ({
    id: randomUUID(),
    clinic_id: hosp.clinicId,
    name,
    category: 'consultation',
    price: 2000,
    active: true,
    created_by: staffIdOf(hosp, 'director1'),
    seq: i + 1,
  }))
  const admin = makeE2eAdminClient()
  const { error } = await admin.from('services').insert(rows)
  if (error) throw error
  const { error: seqError } = await admin
    .from('clinics')
    .update({ last_seq: rows.length })
    .eq('id', hosp.clinicId)
  if (seqError) throw seqError
  return rows.map((r) => r.id)
}

test.describe('Cashier look, part A: what the screen says is what the server holds', () => {
  test.setTimeout(120_000)

  test('1, 10, 11: a price cannot go around the second yes, and typing replaces an amount', async ({
    page,
  }) => {
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code: `cla1-${Date.now().toString(36)}`,
      name: 'Second Yes Clinic',
      shortName: 'Clinic',
      staffSpecs: STAFF,
    })
    try {
      const [serviceId] = await addServices(hosp, ['Dressing'])
      await start(page, hosp, 'accountant1')
      await openSettings(page, 'Services')
      const price = page.getByLabel('Price 1', { exact: true })
      await expect(price).toHaveValue('2,000')

      // 11: one click, then typing, replaces the amount instead of adding to it.
      await price.click()
      await page.keyboard.type('3500')
      await page.keyboard.press('Enter')

      // 10: the row says that a second person must agree, and shows the new price.
      await expect(page.getByText('Waits for a second yes')).toBeVisible()
      await expect(price).toHaveValue(/^3,?500$/)
      const waitingLists = async () => {
        const { data } = await admin
          .from('price_lists')
          .select('items')
          .eq('clinic_id', hosp.clinicId)
          .eq('status', 'waiting')
        return (data ?? []).flatMap((r) =>
          (r.items as { new_price: number }[]).map((i) => i.new_price),
        )
      }
      await expect.poll(waitingLists, { timeout: 15_000 }).toEqual([3500])

      // 1: stopping the service and entering it again does not carry the price in.
      await page.getByRole('button', { name: /^Stop using/ }).click()
      await expect(page.getByText(/is no longer on offer/)).toBeVisible()
      const name = page.getByLabel('Name 1', { exact: true })
      await name.fill('Dressing')
      await page.getByLabel('Price 1', { exact: true }).fill('9000')
      await page.keyboard.press('Enter')
      await expect(page.getByText('Waits for a second yes')).toBeVisible()
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from('services')
              .select('active, price')
              .eq('clinic_id', hosp.clinicId)
              .eq('active', true)
            return data
          },
          { timeout: 15_000 },
        )
        .toHaveLength(1)
      const { data: rows } = await admin
        .from('services')
        .select('id, active, price')
        .eq('clinic_id', hosp.clinicId)
      expect(rows!.some((r) => r.price === 9000 || r.price === 3500)).toBe(
        false,
      )
      expect(rows!.find((r) => r.id === serviceId)?.active).toBe(false)
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('2, 3, 4: role change while the Director is away, the words, and an exact undo', async ({
    page,
    browser,
  }) => {
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code: `cla2-${Date.now().toString(36)}`,
      name: 'Exact Undo Clinic',
      shortName: 'Clinic',
      staffSpecs: STAFF,
    })
    const other = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    })
    try {
      const target = staffIdOf(hosp, 'cashier1')
      const rolesNow = async () => {
        const { data } = await admin
          .from('staff')
          .select('roles, active')
          .eq('id', target)
          .single()
        return data
      }
      const pDir = await other.newPage()
      await Promise.all([
        start(page, hosp, 'accountant1'),
        start(pDir, hosp, 'director1'),
      ])
      await openSettings(page, 'Staff')
      const editGrace = async () => {
        await page
          .getByRole('row', { name: /Grace Ndi/ })
          .getByRole('button', { name: /Edit/ })
          .click()
        return page.getByRole('dialog')
      }

      // 4: Save, for an accountant, gives the two choices.
      let dialog = await editGrace()
      await dialog.getByRole('button', { name: /^Storekeeper/ }).click()
      await expect(
        dialog.getByRole('button', { name: 'Ask the director' }),
      ).toBeVisible()
      await dialog
        .getByRole('button', { name: 'Director not here, approve now' })
        .click()
      await expect
        .poll(async () => (await rolesNow())?.roles.slice().sort(), {
          timeout: 15_000,
        })
        .toEqual(['cashier', 'storekeeper'])

      // 3: the Director reads what changed, with the old and the new role.
      await expect(
        pDir.getByText('The role of Grace Ndi was changed').first(),
      ).toBeVisible({ timeout: 20_000 })
      await expect(
        pDir.getByText(/Cashier → Cashier, Storekeeper/).first(),
      ).toBeVisible()

      // 2: Undo gives back exactly the old role, and the person keeps working.
      await openSettings(pDir, 'Staff')
      await pDir.getByRole('tab', { name: /Requests/ }).click()
      await pDir
        .getByRole('row', { name: /Grace Ndi/ })
        .getByRole('button', { name: 'Review decision' })
        .click()
      await pDir
        .getByRole('dialog')
        .getByRole('button', { name: 'Undo', exact: true })
        .click()
      await expect(
        pDir.getByText('Grace Ndi has the old role again.'),
      ).toBeVisible({ timeout: 15_000 })
      await expect
        .poll(rolesNow, { timeout: 15_000 })
        .toEqual({ roles: ['cashier'], active: true })

      // 4: Ask the director changes nothing until the Director says yes.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(
        page
          .getByRole('row', { name: /Grace Ndi/ })
          .getByRole('cell', { name: 'Cashier', exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      dialog = await editGrace()
      await dialog.getByRole('button', { name: /^Pharmacist/ }).click()
      await dialog.getByRole('button', { name: 'Ask the director' }).click()
      await expect(
        page.getByText('Sent to the director for approval.'),
      ).toBeVisible({ timeout: 15_000 })
      expect((await rolesNow())?.roles).toEqual(['cashier'])
      await expect(
        pDir.getByText('Change the role of Grace Ndi').first(),
      ).toBeVisible({ timeout: 20_000 })
      await pDir
        .getByRole('row', { name: /Grace Ndi/ })
        .getByRole('button', { name: 'Review request' })
        .click()
      await pDir
        .getByRole('dialog')
        .getByRole('button', { name: 'Approve', exact: true })
        .click()
      await expect
        .poll(async () => (await rolesNow())?.roles.slice().sort(), {
          timeout: 15_000,
        })
        .toEqual(['cashier', 'pharmacist'])
    } finally {
      await other.close()
      await deleteE2eHospital(hosp.code)
    }
  })

  test('5: a refused activation leaves the password alone', async () => {
    const hosp = await createE2eHospital({
      code: `cla5-${Date.now().toString(36)}`,
      name: 'Password Clinic',
      shortName: 'Clinic',
      staffSpecs: STAFF,
    })
    try {
      const cfg = getE2eSupabaseConfig()
      const { token } = await signedIn(hosp, 'accountant1')
      const res = await fetch(`${cfg.supabaseUrl}/functions/v1/staff-admin`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: cfg.publishableKey,
          'Content-Type': 'application/json',
          'X-Hospital-Code': hosp.code,
        },
        body: JSON.stringify({
          hospital_code: hosp.code,
          action: 'activate',
          staff_id: staffIdOf(hosp, 'cashier1'),
          password: 'Another-Pass-2027',
          request_id: randomUUID(),
        }),
      })
      expect(res.status).toBe(400)
      // The person can still log in with the password they had.
      await signedIn(hosp, 'cashier1')
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })

  test('7, 8, 9: Online only after the server answered, waiting work goes at once, one message after an outage', async ({
    page,
  }) => {
    const admin = makeE2eAdminClient()
    const hosp = await createE2eHospital({
      code: `cla7-${Date.now().toString(36)}`,
      name: 'Outage Clinic',
      shortName: 'Clinic',
      staffSpecs: STAFF.map((s) =>
        s.username === 'cashier1' ? { ...s, roles: ['cashier', 'admin'] } : s,
      ),
    })
    try {
      const serviceIds = await addServices(
        hosp,
        [1, 2, 3, 4, 5, 6].map((n) => `Service ${n}`),
      )
      await start(page, hosp, 'cashier1')
      await expect(page.getByRole('button', { name: /^Online/ })).toBeVisible()

      // 7: the computer has a network, but the server cannot be reached.
      const { supabaseUrl } = getE2eSupabaseConfig()
      const server = new RegExp(
        `^${supabaseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`,
      )
      await page
        .context()
        .route(server, (route) => route.abort('connectionfailed'))
      await registerPatientViaUi(page, {
        name: 'Outage Patient',
        returnToList: true,
      })
      await expect(page.getByRole('button', { name: /^Online/ })).toHaveCount(
        0,
        { timeout: 20_000 },
      )
      await expect(
        page
          .locator('[data-slot="side-menu"]')
          .getByText(/1 change/)
          .first(),
      ).toBeVisible()

      // Meanwhile somebody else enters six price lists that wait for a yes.
      const { client } = await signedIn(hosp, 'treasurer1')
      const deviceId = await deviceFor(client, hosp.code)
      for (const id of serviceIds) {
        const { data, error } = await client.rpc('push_ops', {
          p_hospital_code: hosp.code,
          p_sent_at: new Date().toISOString(),
          p_ops: [
            {
              op_id: randomUUID(),
              type: 'price_list.enter',
              device_id: deviceId,
              created_at: new Date(Date.now() - 1000).toISOString(),
              payload: {
                id: randomUUID(),
                kind: 'prices',
                note: 'Meeting',
                items: [
                  { target_type: 'service', target_id: id, new_price: 2500 },
                ],
              },
            },
          ],
        })
        if (error) throw error
        expect(data[0].status).toBe('ok')
      }

      // 8: as soon as the server answers, the waiting work is there. Nobody presses anything.
      await page.context().unroute(server)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect
        .poll(
          async () => {
            const { count } = await admin
              .from('patients')
              .select('id', { count: 'exact', head: true })
              .eq('clinic_id', hosp.clinicId)
              .eq('full_name', 'Outage Patient')
            return count
          },
          { timeout: 15_000 },
        )
        .toBe(1)
      // 9: six events make one message.
      await expect(
        page.locator('[data-slot="toast"]', {
          hasText: '6 new notifications',
        }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 15_000,
      })
    } finally {
      await deleteE2eHospital(hosp.code)
    }
  })
})
