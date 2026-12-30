import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { chromium, expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  registerPatientViaUi,
  renamePatientViaUi,
  typePin,
} from './helpers/supabaseE2e.js'

test.describe('Stage 2b Sync requirements against real local Supabase', () => {
  test('20 offline changes survive closing the browser, then arrive once each in order; and lost HTTP answer after server commit never doubles', async () => {
    test.setTimeout(120_000)
    const code = `sync-20-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Offline 20 Clinic',
      shortName: 'Offline 20',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const userDataDir = mkdtempSync(path.join(tmpdir(), 'mpg-e2e-20-'))

    try {
      let context = await chromium.launchPersistentContext(userDataDir, {
        baseURL: 'http://localhost:4173',
      })
      let page = await context.newPage()

      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
      })

      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
      await context.setOffline(true)

      for (let i = 1; i <= 20; i++) {
        await registerPatientViaUi(page, {
          name: `Offline Patient ${String(i).padStart(2, '0')}`,
          returnToList: true,
        })
      }

      await expect(page.getByText('Offline Patient 20').first()).toBeVisible()
      await expect(page.getByText('20 changes waiting')).toBeVisible()

      // Completely close the browser while offline
      await context.close()

      // Reopen fresh browser on same persistent profile, still offline first, then unlock
      context = await chromium.launchPersistentContext(userDataDir, {
        baseURL: 'http://localhost:4173',
      })
      page = await context.newPage()
      await context.setOffline(true)
      await page.goto(`/h/${code}/`)
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '1357')
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(page.getByText('Offline Patient 20').first()).toBeVisible()

      // Reconnect -> all 20 sync cleanly once each in order
      await context.setOffline(false)
      await expect(page.getByText('Online', { exact: true })).toBeVisible({
        timeout: 15_000,
      })

      const admin = makeE2eAdminClient()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('patients')
            .select('full_name, seq')
            .eq('clinic_id', hosp.clinicId)
            .order('seq', { ascending: true })
          return data?.length ?? 0
        })
        .toBe(20)

      const { data: rows } = await admin
        .from('patients')
        .select('full_name, seq')
        .eq('clinic_id', hosp.clinicId)
        .order('seq', { ascending: true })

      expect(rows?.map((r) => r.full_name)).toEqual(
        Array.from(
          { length: 20 },
          (_, i) => `Offline Patient ${String(i + 1).padStart(2, '0')}`,
        ),
      )

      // Now test lost HTTP response AFTER real server commit: forward once, abort reply, let retry succeed
      let intercepted = false
      await page.route('**/rest/v1/rpc/push_ops', async (route) => {
        if (!intercepted) {
          intercepted = true
          await route.fetch()
          await route.abort('failed')
          return
        }
        await route.continue()
      })

      await registerPatientViaUi(page, {
        name: 'Lost Response Patient',
        returnToList: true,
      })

      await expect
        .poll(async () => {
          const { data } = await admin
            .from('patients')
            .select('id')
            .eq('clinic_id', hosp.clinicId)
            .eq('full_name', 'Lost Response Patient')
          return data?.length ?? 0
        })
        .toBe(1)

      // Wait for retry backoff (2s) to re-send safely and clear Waiting locally
      await expect(
        page
          .locator('tr', { hasText: 'Lost Response Patient' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 15_000 })

      const { data: lostCheck } = await admin
        .from('patients')
        .select('id')
        .eq('clinic_id', hosp.clinicId)
        .eq('full_name', 'Lost Response Patient')
      expect(lostCheck).toHaveLength(1)

      await context.close()
    } finally {
      try {
        rmSync(userDataDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        })
      } catch {
        // Ignore transient Windows profile lock
      }
      await deleteE2eHospital(code)
    }
  })

  test('two browsers write simultaneously and a third updates live; and two tabs use one leader then fail over', async ({
    browser,
  }) => {
    test.setTimeout(60_000)
    const code = `sync-live-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Multi Browser Clinic',
      shortName: 'Multi Clinic',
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
        {
          username: 'admin',
          full_name: 'Helen Mbua',
          roles: ['admin', 'cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx1 = await browser.newContext()
    const ctx2 = await browser.newContext()
    const ctx3 = await browser.newContext()

    try {
      const p1 = await ctx1.newPage()
      const p2 = await ctx2.newPage()
      const p3 = await ctx3.newPage()

      await Promise.all([
        completeBrowserOnboarding(p1, {
          code,
          username: hosp.staff[0].username,
          password: hosp.staff[0].password,
          pin: '1111',
        }),
        completeBrowserOnboarding(p2, {
          code,
          username: hosp.staff[1].username,
          password: hosp.staff[1].password,
          pin: '2222',
        }),
        completeBrowserOnboarding(p3, {
          code,
          username: hosp.staff[2].username,
          password: hosp.staff[2].password,
          pin: '3333',
        }),
      ])

      await Promise.all([
        p1.getByRole('link', { name: 'Patients' }).click(),
        p2.getByRole('link', { name: 'Patients' }).click(),
        p3.getByRole('link', { name: 'Patients' }).click(),
      ])
      await Promise.all([
        expect(p1.getByRole('heading', { name: 'Patients' })).toBeVisible(),
        expect(p2.getByRole('heading', { name: 'Patients' })).toBeVisible(),
        expect(p3.getByRole('heading', { name: 'Patients' })).toBeVisible(),
      ])

      // Open a second tab in ctx1 -> single push & realtime channel via navigator.locks
      let ctx1PushCount = 0
      await ctx1.route('**/rest/v1/rpc/push_ops', async (route) => {
        ctx1PushCount += 1
        await route.continue()
      })
      const p1TabB = await ctx1.newPage()
      await p1TabB.goto(`/h/${code}/patients`)
      await p1TabB.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(p1TabB, '1111')
      await expect(
        p1TabB.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()

      // Save simultaneously in ctx1 (p1) and ctx2 (p2)
      await Promise.all([
        registerPatientViaUi(p1, {
          name: 'Alpha Simultaneous',
          returnToList: true,
        }),
        registerPatientViaUi(p2, {
          name: 'Beta Simultaneous',
          returnToList: true,
        }),
      ])

      // Context 3 receives both live without reloading
      await expect(p3.getByText('Alpha Simultaneous').first()).toBeVisible({
        timeout: 15_000,
      })
      await expect(p3.getByText('Beta Simultaneous').first()).toBeVisible({
        timeout: 15_000,
      })
      expect(ctx1PushCount).toBe(1)

      // Close first tab (leader) in ctx1 -> p1TabB takes over syncing!
      await p1.close()
      await ctx1.setOffline(true)
      await registerPatientViaUi(p1TabB, {
        name: 'Failover Leader Save',
        returnToList: true,
      })
      await expect(
        p1TabB.getByText('Failover Leader Save').first(),
      ).toBeVisible()

      await ctx1.setOffline(false)
      await expect(p3.getByText('Failover Leader Save').first()).toBeVisible({
        timeout: 15_000,
      })
    } finally {
      await ctx1.close()
      await ctx2.close()
      await ctx3.close()
      await deleteE2eHospital(code)
    }
  })

  test('waiting local change stays visible over incoming change to same patient, then all converge; and refused role Try again / Set aside work end-to-end', async ({
    browser,
  }) => {
    test.setTimeout(60_000)
    const code = `sync-conf-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Conflict Clinic',
      shortName: 'Conflict Clinic',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'admin',
          full_name: 'Helen Mbua',
          roles: ['admin', 'cashier'],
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
        }),
        completeBrowserOnboarding(p2, {
          code,
          username: hosp.staff[1].username,
          password: hosp.staff[1].password,
          pin: '2222',
        }),
      ])

      await p1.getByRole('link', { name: 'Patients' }).click()
      await p2.getByRole('link', { name: 'Patients' }).click()

      // Cashier saves shared patient
      await registerPatientViaUi(p1, {
        name: 'Shared Patient',
        returnToList: true,
      })
      await expect(p2.getByText('Shared Patient').first()).toBeVisible({
        timeout: 15_000,
      })

      // Block push_ops temporarily on p1 while leaving pull open, rename on both computers
      await ctx1.route('**/rest/v1/rpc/push_ops', (route) =>
        route.abort('failed'),
      )
      await renamePatientViaUi(p1, {
        currentName: 'Shared Patient',
        newName: 'Local Waiting Name',
        returnToList: true,
      })
      await expect(p1.getByText('Local Waiting Name').first()).toBeVisible()

      // Another update happens cleanly on server at monotonic next_seq without breaking future seq order
      const admin = makeE2eAdminClient()
      const { data: sharedRow } = await admin
        .from('patients')
        .select('id')
        .eq('clinic_id', hosp.clinicId)
        .eq('full_name', 'Shared Patient')
        .single()
      const { data: clinicSeqRow } = await admin
        .from('clinics')
        .select('last_seq')
        .eq('id', hosp.clinicId)
        .single()
      const nextSeq = Number(clinicSeqRow?.last_seq ?? 3) + 1
      await admin
        .from('patients')
        .update({ full_name: 'Other Computer Name', seq: nextSeq })
        .eq('id', sharedRow!.id)
      await admin
        .from('clinics')
        .update({ last_seq: nextSeq })
        .eq('id', hosp.clinicId)

      // Force p1 pull while push is still blocked -> waiting local edit stays visible!
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p1.getByText('Local Waiting Name').first()).toBeVisible()

      // Unblock push -> Local Waiting Name pushes and wins; ctx2 sees Local Waiting Name too
      await ctx1.unroute('**/rest/v1/rpc/push_ops')
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        p1
          .locator('tr', { hasText: 'Local Waiting Name' })
          .getByText('Waiting', { exact: true }),
      ).toHaveCount(0, { timeout: 15_000 })
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p2.getByText('Local Waiting Name').first()).toBeVisible({
        timeout: 15_000,
      })

      // Admin loses cashier role on server while offline -> tries saving twice -> both rejected ("Not saved")
      await ctx2.setOffline(true)
      await admin
        .from('staff')
        .update({ roles: ['admin'] })
        .eq('id', hosp.staff[1].staffId)

      await registerPatientViaUi(p2, {
        name: 'Refused Retry Patient',
        returnToList: true,
      })
      await registerPatientViaUi(p2, {
        name: 'Refused Set Aside Patient',
        returnToList: true,
      })

      await ctx2.setOffline(false)
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        p2
          .locator('tr', { hasText: 'Refused Retry Patient' })
          .getByText('Not saved'),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        p2
          .locator('tr', { hasText: 'Refused Set Aside Patient' })
          .getByText('Not saved'),
      ).toBeVisible({ timeout: 15_000 })

      // Fix role on server -> Try again saves Refused Retry Patient once
      await admin
        .from('staff')
        .update({ roles: ['admin', 'cashier'] })
        .eq('id', hosp.staff[1].staffId)

      await p2.getByRole('button', { name: /needs? attention/i }).click()
      await p2.getByRole('button', { name: 'Try again' }).first().click()

      // Set aside second one with reason
      await p2.getByRole('button', { name: 'Set aside' }).first().click()
      await p2.getByLabel('Reason').fill('Duplicate practice entry')
      await p2.getByRole('button', { name: 'Set aside' }).last().click()
      await p2.getByRole('button', { name: 'Close' }).first().click()

      await expect(
        p2
          .locator('tr', { hasText: 'Refused Retry Patient' })
          .getByText('Not saved'),
      ).toHaveCount(0, { timeout: 15_000 })
      await expect(
        p2
          .locator('tr', { hasText: 'Refused Retry Patient' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 15_000 })
      await expect(p2.getByText('Refused Set Aside Patient')).toHaveCount(0)

      // Check ops log contains op.set_aside with reason
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('ops')
            .select('type, content')
            .eq('clinic_id', hosp.clinicId)
            .eq('type', 'op.set_aside')
          return data?.length ?? 0
        })
        .toBe(1)
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('cut multi-page download resumes cleanly; DB restore replays from two computers; and signal debounce + 1h idle polling limits hold', async ({
    browser,
  }) => {
    const code = `sync-rest-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Restore Clinic',
      shortName: 'Restore Clinic',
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

    const admin = makeE2eAdminClient()
    // Seed 2,250 patients so initial download requires 2 pages (>2000 limit)
    const batchRows = Array.from({ length: 2250 }, (_, idx) => ({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      patient_number: `P-${String(idx + 1).padStart(4, '0')}`,
      full_name: `Seeded Patient ${idx + 1}`,
      sex: 'unknown',
      created_by: hosp.staff[0].staffId,
      seq: idx + 2,
    }))
    for (let off = 0; off < batchRows.length; off += 500) {
      await admin.from('patients').insert(batchRows.slice(off, off + 500))
    }
    await admin
      .from('clinics')
      .update({ last_seq: 2251, next_patient_seq: 2251 })
      .eq('id', hosp.clinicId)

    const ctx1 = await browser.newContext()
    const ctx2 = await browser.newContext()
    try {
      const p1 = await ctx1.newPage()
      let pullCallsOnFirst = 0
      let allowResumePull = false
      await ctx1.route('**/rest/v1/rpc/pull_changes', async (route) => {
        pullCallsOnFirst += 1
        if (pullCallsOnFirst >= 2 && !allowResumePull) {
          await route.abort('failed')
          return
        }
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

      // Download stalled on 2nd page showing progress > 0 from Page 1
      await expect(
        p1.getByRole('heading', { name: "Getting your hospital's data" }),
      ).toBeVisible()
      await expect(p1.getByRole('button', { name: 'Try again' })).toBeVisible({
        timeout: 15_000,
      })

      allowResumePull = true
      await p1.getByRole('button', { name: 'Try again' }).click()
      await expect(p1.getByRole('heading', { name: 'Cashier' })).toBeVisible({
        timeout: 20_000,
      })

      // Onboard second computer cleanly too
      const p2 = await ctx2.newPage()
      await completeBrowserOnboarding(p2, {
        code,
        username: hosp.staff[1].username,
        password: hosp.staff[1].password,
        pin: '2222',
      })

      // Save one single change from p1 and verify reply holds ONLY that 1 row
      let deltaReplyCount = -1
      await p2.route('**/rest/v1/rpc/pull_changes', async (route) => {
        const res = await route.fetch()
        const json = (await res.json()) as { changes?: unknown[] }
        if (Array.isArray(json.changes) && json.changes.length === 1) {
          deltaReplyCount = json.changes.length
        }
        await route.fulfill({ response: res, json })
      })

      await p1.getByRole('link', { name: 'Patients' }).click()
      await p2.getByRole('link', { name: 'Patients' }).click()
      await registerPatientViaUi(p1, {
        name: 'Pre-Restore Computer 1',
        returnToList: true,
      })
      await expect(p2.getByText('Pre-Restore Computer 1').first()).toBeVisible({
        timeout: 15_000,
      })
      expect(deltaReplyCount).toBe(1)

      // Computer 2 saves one before backup loss simulation
      await registerPatientViaUi(p2, {
        name: 'Pre-Restore Computer 2',
        returnToList: true,
      })
      await expect(p1.getByText('Pre-Restore Computer 2').first()).toBeVisible({
        timeout: 15_000,
      })

      // Simulate older copy restored on server + mark restored
      await admin
        .from('patients')
        .delete()
        .eq('clinic_id', hosp.clinicId)
        .in('full_name', ['Pre-Restore Computer 1', 'Pre-Restore Computer 2'])
      await admin.from('ops').delete().eq('clinic_id', hosp.clinicId)
      await admin
        .from('clinics')
        .update({ data_version: 2, last_seq: 2251 })
        .eq('id', hosp.clinicId)

      // While offline/restoring, C1 also adds an after-restore op
      await ctx1.setOffline(true)
      await registerPatientViaUi(p1, {
        name: 'During-Restore Computer 1',
        returnToList: true,
      })
      await ctx1.setOffline(false)

      // Trigger sync on both computers -> both detect data_version=2, re-register, replay, and converge!
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))

      await expect(
        p2.getByText('During-Restore Computer 1').first(),
      ).toBeVisible({
        timeout: 20_000,
      })
      await expect(p1.getByText('Pre-Restore Computer 2').first()).toBeVisible({
        timeout: 20_000,
      })
      await expect(p2.getByText('Pre-Restore Computer 1').first()).toBeVisible({
        timeout: 20_000,
      })

      const { data: finalRows } = await admin
        .from('patients')
        .select('full_name')
        .eq('clinic_id', hosp.clinicId)
        .in('full_name', [
          'Pre-Restore Computer 1',
          'Pre-Restore Computer 2',
          'During-Restore Computer 1',
        ])
      expect(finalRows).toHaveLength(3)
    } finally {
      await ctx1.close()
      await ctx2.close()
      await deleteE2eHospital(code)
    }
  })

  test('idle hour causes at most 12 pull requests and 100 rapid signals debounce to at most 2', async ({
    browser,
  }) => {
    const code = `sync-rate-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Rate Clinic',
      shortName: 'Rate Clinic',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    try {
      await page.clock.install()
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
      })

      let idleHourPulls = 0
      await page.route('**/rest/v1/rpc/pull_changes', async (route) => {
        idleHourPulls += 1
        await route.continue()
      })

      // Fast-forward 1 full hour cleanly with safety timer active
      await page.clock.fastForward('01:00:00')
      expect(idleHourPulls).toBeLessThanOrEqual(12)

      // Burst 100 online/visibility/sync signals within 1 second -> <= 2 pull requests
      const beforeBurst = idleHourPulls
      await page.evaluate(() => {
        for (let i = 0; i < 100; i++) {
          window.dispatchEvent(new Event('online'))
        }
      })
      await page.waitForTimeout(1200)
      expect(idleHourPulls - beforeBurst).toBeLessThanOrEqual(2)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Items 1 & 2: preserves newer offline edit order after 503 failure and across computer clock rollback', async ({
    browser,
  }) => {
    test.setTimeout(60_000)
    const code = `sync-ord-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Order Clinic',
      shortName: 'Order Clinic',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Daniel Fon',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'cashier2',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    const admin = makeE2eAdminClient()

    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await registerPatientViaUi(page, {
        name: 'Initial Shared Name',
        returnToList: true,
      })
      await expect(
        page
          .locator('tr', { hasText: 'Initial Shared Name' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 15_000 })

      // Register Grace on the same computer while online
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.getByRole('button', { name: 'Someone else' }).click()
      await page.getByLabel('Username').fill(hosp.staff[1].username)
      await page.getByLabel('Password').fill(hosp.staff[1].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '2222')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('2222')
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Switch back to Daniel, go offline, rename to Daniel Older Edit
      await page.getByRole('button', { name: /Daniel Fon/ }).click()
      await typePin(page, '1111')
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
      await ctx.setOffline(true)

      await renamePatientViaUi(page, {
        currentName: 'Initial Shared Name',
        newName: 'Daniel Older Edit',
        returnToList: true,
      })
      await expect(page.getByText('Daniel Older Edit').first()).toBeVisible()
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Unlock as Grace, roll computer clock back 2 hours, and rename to Grace Final Edit
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '2222')
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
      await expect(page.getByText('Daniel Older Edit').first()).toBeVisible()

      await page.evaluate(() => {
        const w = window as unknown as {
          __origDateNow?: () => number
          __origToIso?: () => string
        }
        w.__origDateNow = Date.now
        Date.now = () =>
          (w.__origDateNow ? w.__origDateNow() : 0) - 2 * 3600_000
        const origIso = Date.prototype.toISOString
        w.__origToIso = origIso
        Date.prototype.toISOString = function () {
          return origIso.call(new Date(this.getTime() - 2 * 3600_000))
        }
      })
      await renamePatientViaUi(page, {
        currentName: 'Daniel Older Edit',
        newName: 'Grace Final Edit',
        returnToList: true,
      })
      await page.evaluate(() => {
        const w = window as unknown as {
          __origDateNow?: () => number
          __origToIso?: () => string
        }
        if (w.__origDateNow) Date.now = w.__origDateNow
        if (w.__origToIso) Date.prototype.toISOString = w.__origToIso
      })
      await expect(page.getByText('Grace Final Edit').first()).toBeVisible()

      // Fail first push_ops batch with HTTP 503 so retry must still send Daniel before Grace
      let failedOnce = false
      await page.route('**/rest/v1/rpc/push_ops', async (route) => {
        if (!failedOnce) {
          failedOnce = true
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Service Unavailable' }),
          })
          return
        }
        await route.continue()
      })

      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))

      await expect(
        page
          .locator('tr', { hasText: 'Grace Final Edit' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 20_000,
      })

      const { data: serverRows } = await admin
        .from('patients')
        .select('full_name')
        .eq('clinic_id', hosp.clinicId)
      expect(serverRows?.map((r) => r.full_name)).toEqual(['Grace Final Edit'])
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Item 3: keeps expired stored session through offline outage and syncs on reconnect without re-login', async ({
    browser,
  }) => {
    const code = `sync-exp-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Expired Offline Clinic',
      shortName: 'Exp Offline',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    const admin = makeE2eAdminClient()

    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()

      // Go offline and expire stored Supabase access token timestamp
      await ctx.setOffline(true)
      await page.evaluate((c) => {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i)
          if (
            k &&
            k.startsWith(`mpg-carehub:auth:${c}:`) &&
            !k.endsWith('-user')
          ) {
            const parsed = JSON.parse(window.localStorage.getItem(k) || '{}')
            parsed.expires_at = Math.floor(Date.now() / 1000) - 600
            window.localStorage.setItem(k, JSON.stringify(parsed))
          }
        }
      }, code)

      await registerPatientViaUi(page, {
        name: 'Offline Expired Sync',
        returnToList: true,
      })
      await expect(page.getByText('Offline Expired Sync').first()).toBeVisible()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.waitForTimeout(500)

      // Must NOT falsely say Login needed while offline
      await expect(page.getByText('Login needed.')).toHaveCount(0)

      // Reconnect -> refreshes token seamlessly and syncs without re-login
      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))

      await expect(
        page
          .locator('tr', { hasText: 'Offline Expired Sync' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 20_000 })

      const { data: rows } = await admin
        .from('patients')
        .select('full_name')
        .eq('clinic_id', hosp.clinicId)
      expect(rows?.map((r) => r.full_name)).toEqual(['Offline Expired Sync'])
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Item 4 & Item 9: resumes mid-restore cleanup after reload and keeps at most one pull across 4 lock/unlock cycles', async ({
    browser,
  }) => {
    test.setTimeout(60_000)
    const code = `sync-res-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Resume LockSync Clinic',
      shortName: 'Resume Sync',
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
    // Seed 2,050 patients so pull_changes spans 2 pages (2,000 + 50)
    const keptRows = Array.from({ length: 2049 }, (_, i) => ({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      patient_number: `P-${String(i + 1).padStart(4, '0')}`,
      full_name: `Kept Row ${i + 1}`,
      sex: 'unknown',
      created_by: hosp.staff[0].staffId,
      seq: 10 + i,
    }))
    const ghostId = randomUUID()
    keptRows.push({
      id: ghostId,
      clinic_id: hosp.clinicId,
      patient_number: 'P-9999',
      full_name: 'Ghost Must Vanish',
      sex: 'unknown',
      created_by: hosp.staff[0].staffId,
      seq: 2060,
    })
    for (let i = 0; i < keptRows.length; i += 500) {
      const { error } = await admin
        .from('patients')
        .insert(keptRows.slice(i, i + 500))
      if (error) throw error
    }
    await admin
      .from('clinics')
      .update({ last_seq: 2060 })
      .eq('id', hosp.clinicId)

    const ctx = await browser.newContext()
    const page = await ctx.newPage()

    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })

      // Item 9: 4 rapid lock/unlock cycles while pull_changes is slow -> <= 1 concurrent pull, no duplicate cursor
      let inFlight = 0
      let maxInFlight = 0
      const cursorsSeen: number[] = []
      await page.route('**/rest/v1/rpc/pull_changes', async (route) => {
        inFlight += 1
        if (inFlight > maxInFlight) maxInFlight = inFlight
        const body = route.request().postDataJSON() as { p_since_seq?: number }
        cursorsSeen.push(Number(body?.p_since_seq ?? 0))
        await new Promise((r) => setTimeout(r, 250))
        inFlight -= 1
        await route.continue().catch(() => {})
      })
      for (let cycle = 0; cycle < 4; cycle++) {
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await page.getByRole('button', { name: 'Sign out' }).click()
        await page.getByRole('button', { name: /Grace Ndi/ }).click()
        await typePin(page, '1111')
      }
      await page.unroute('**/rest/v1/rpc/pull_changes')
      expect(maxInFlight).toBeLessThanOrEqual(1)
      // At data_version=1 & last_seq=2060, each cycle pulls incrementally (no repeated cursor=0 page scan)
      expect(cursorsSeen.filter((c) => c === 0).length).toBeLessThanOrEqual(1)

      // Item 4: Simulate restore on server removing ghostId and bumping data_version = 2
      await admin.from('patients').delete().eq('id', ghostId)
      await admin
        .from('clinics')
        .update({ data_version: 2, last_seq: 2061 })
        .eq('id', hosp.clinicId)

      let cutPage2 = false
      await page.route('**/rest/v1/rpc/pull_changes', async (route) => {
        const body = route.request().postDataJSON() as { p_since_seq?: number }
        if (!cutPage2 && Number(body?.p_since_seq ?? 0) > 0) {
          cutPage2 = true
          await route.abort('failed')
          return
        }
        await route.continue()
      })

      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect.poll(() => cutPage2, { timeout: 15_000 }).toBe(true)

      // Close/reload mid-restore, unroute network failure, unlock -> resumes cleanup and removes ghost row!
      await page.unroute('**/rest/v1/rpc/pull_changes')
      await page.reload()
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '1111')
      await page.evaluate(() => window.dispatchEvent(new Event('online')))

      await expect
        .poll(
          async () =>
            page.evaluate(async (c) => {
              const req = indexedDB.open(`mpg-carehub-${c}`)
              return await new Promise<boolean>((resolve) => {
                req.onsuccess = () => {
                  const db = req.result
                  const tx = db.transaction('device_settings', 'readonly')
                  const getJob = tx
                    .objectStore('device_settings')
                    .get('restore_job')
                  getJob.onsuccess = () => {
                    const syncReq = tx
                      .objectStore('device_settings')
                      .get('sync')
                    syncReq.onsuccess = () => {
                      const dv = syncReq.result?.value?.data_version
                      db.close()
                      resolve(!getJob.result && dv === 2)
                    }
                  }
                }
              })
            }, code),
          { timeout: 20_000 },
        )
        .toBe(true)

      const ghostExists = await page.evaluate(
        async ({ c, gId }) => {
          const req = indexedDB.open(`mpg-carehub-${c}`)
          return await new Promise<boolean>((resolve) => {
            req.onsuccess = () => {
              const db = req.result
              const getReq = db
                .transaction('patients', 'readonly')
                .objectStore('patients')
                .get(gId)
              getReq.onsuccess = () => {
                const found = Boolean(getReq.result)
                db.close()
                resolve(found)
              }
            }
          })
        },
        { c: code, gId: ghostId },
      )
      expect(ghostExists).toBe(false)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('PR3-followup 1: two-window restore with saves at start/middle/end in Window 2 and leader close preserves all server records plus waiting ops', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const code = `sync-2wr-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Two Window Restore Clinic',
      shortName: '2W Restore',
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
    // Seed 2,500 server patients (2 pages of pull_changes: 2,000 + 500)
    const seeded = Array.from({ length: 2500 }, (_, i) => ({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      patient_number: `P-${String(i + 1).padStart(4, '0')}`,
      full_name: `Restore Baseline ${i + 1}`,
      sex: 'unknown',
      created_by: hosp.staff[0].staffId,
      seq: 10 + i,
    }))
    for (let i = 0; i < seeded.length; i += 500) {
      const { error } = await admin
        .from('patients')
        .insert(seeded.slice(i, i + 500))
      if (error) throw error
    }
    await admin
      .from('clinics')
      .update({ last_seq: 2510 })
      .eq('id', hosp.clinicId)

    const ctx = await browser.newContext()
    const win1 = await ctx.newPage()
    const win2 = await ctx.newPage()

    const countLocalState = (p: import('@playwright/test').Page, c: string) =>
      p.evaluate(async (hospCode) => {
        const req = indexedDB.open(`mpg-carehub-${hospCode}`)
        return await new Promise<{
          patients: number
          clinics: number
          lastSeq: number
          dataVersion: number
        }>((resolve) => {
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction(
              ['patients', 'clinics', 'device_settings'],
              'readonly',
            )
            const pReq = tx.objectStore('patients').count()
            const cReq = tx.objectStore('clinics').count()
            const sReq = tx.objectStore('device_settings').get('sync')
            tx.oncomplete = () => {
              const meta = sReq.result?.value
              db.close()
              resolve({
                patients: pReq.result,
                clinics: cReq.result,
                lastSeq: Number(meta?.last_seq ?? 0),
                dataVersion: Number(meta?.data_version ?? 0),
              })
            }
          }
        })
      }, c)

    try {
      await completeBrowserOnboarding(win1, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await win1.getByRole('link', { name: 'Patients' }).click()

      await win2.goto(`/h/${code}/`)
      await win2.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(win2, '1111')
      await win2.getByRole('link', { name: 'Patients' }).click()
      await expect(
        win2.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()

      // Phase A: Mark database restored (dv=2) and keep page 2 slow so Window 2 saves at start, middle, and end of restore
      let delayRestorePages = true
      await ctx.route('**/rest/v1/rpc/pull_changes', async (route) => {
        if (delayRestorePages) {
          await new Promise((r) => setTimeout(r, 450))
        }
        await route.continue().catch(() => {})
      })

      await admin.rpc('mpg_mark_database_restored', { p_clinic_code: code })

      // Save in Window 2 right as restore starts
      await win1.evaluate(() => window.dispatchEvent(new Event('online')))
      await registerPatientViaUi(win2, {
        name: 'Win2 Start Save',
        returnToList: true,
      })
      await win2.waitForTimeout(350)
      await registerPatientViaUi(win2, {
        name: 'Win2 Middle Save',
        returnToList: true,
      })
      await win2.waitForTimeout(350)
      await registerPatientViaUi(win2, {
        name: 'Win2 End Save',
        returnToList: true,
      })

      delayRestorePages = false
      await expect
        .poll(async () => (await countLocalState(win2, code)).dataVersion, {
          timeout: 30_000,
        })
        .toBe(2)

      // All 3 Window-2 saves must flush once restore completes, and all 2,500 + 3 patients + clinic row stay intact!
      for (const savedName of [
        'Win2 Start Save',
        'Win2 Middle Save',
        'Win2 End Save',
      ]) {
        await expect(
          win2.locator('tr', { hasText: savedName }).getByText('Waiting'),
        ).toHaveCount(0, { timeout: 25_000 })
      }
      const afterPhaseA = await countLocalState(win2, code)
      expect(afterPhaseA.clinics).toBe(1)
      expect(afterPhaseA.patients).toBe(2503)

      // Phase B: Mark restored again (dv=3), save in Window 2, close leader Window 1 halfway -> Window 2 takes over cleanly!
      delayRestorePages = true
      await admin.rpc('mpg_mark_database_restored', { p_clinic_code: code })
      await win1.evaluate(() => window.dispatchEvent(new Event('online')))
      await win2.waitForTimeout(350)
      await registerPatientViaUi(win2, {
        name: 'Win2 Takeover Save',
        returnToList: true,
      })
      await win1.close()

      delayRestorePages = false
      await expect
        .poll(async () => (await countLocalState(win2, code)).dataVersion, {
          timeout: 30_000,
        })
        .toBe(3)
      await expect(
        win2
          .locator('tr', { hasText: 'Win2 Takeover Save' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 25_000 })

      const afterPhaseB = await countLocalState(win2, code)
      expect(afterPhaseB.clinics).toBe(1)
      expect(afterPhaseB.patients).toBe(2504)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('PR3-followup 4: re-logging in after session expiry triggers sync immediately so waiting changes send within seconds and status shows Online', async ({
    browser,
  }) => {
    const code = `sync-relog-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Relogin Sync Clinic',
      shortName: 'Relogin Sync',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx = await browser.newContext()
    const page = await ctx.newPage()

    try {
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      // Save one change offline and expire stored login with explicit invalid_grant response
      await ctx.setOffline(true)
      await registerPatientViaUi(page, {
        name: 'After Relogin Sync',
        returnToList: true,
      })
      await expect(page.getByText('After Relogin Sync').first()).toBeVisible()

      await page.route('**/auth/v1/token**', (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'invalid_grant' }),
        }),
      )
      await page.evaluate((c) => {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i)
          if (
            k &&
            k.startsWith(`mpg-carehub:auth:${c}:`) &&
            !k.endsWith('-user')
          ) {
            const parsed = JSON.parse(window.localStorage.getItem(k) || '{}')
            parsed.expires_at = Math.floor(Date.now() / 1000) - 600
            window.localStorage.setItem(k, JSON.stringify(parsed))
          }
        }
      }, code)

      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        page.getByRole('button', { name: /Login needed\./ }),
      ).toBeVisible({ timeout: 15_000 })

      // Stop mocking auth error and re-login via Connection -> Log in again
      await page.unroute('**/auth/v1/token**')
      await page.getByRole('button', { name: /Login needed\./ }).click()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Log in again' })
        .click()
      await page.getByLabel('Password').fill(hosp.staff[0].password)
      await page.getByRole('button', { name: /^Log in( Enter)?$/ }).click()

      // Within a few seconds (nowhere near 5-minute safety poll), waiting patient clears Waiting and status is Online.
      await expect(
        page
          .locator('tr', { hasText: 'After Relogin Sync' })
          .getByText('Waiting'),
      ).toHaveCount(0, { timeout: 8_000 })
      await expect(page.getByRole('button', { name: /^Online/ })).toBeVisible({
        timeout: 8_000,
      })
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
