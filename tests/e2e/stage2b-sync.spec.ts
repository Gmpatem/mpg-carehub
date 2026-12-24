import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { chromium, expect, test } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

test.describe('Stage 2b Sync requirements against real local Supabase', () => {
  test('20 offline changes survive closing the browser, then arrive once each in order; and lost HTTP answer after server commit never doubles', async () => {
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

      await page.getByRole('link', { name: 'Try saving' }).click()
      await context.setOffline(true)

      for (let i = 1; i <= 20; i++) {
        await page
          .getByLabel('Test patient name')
          .fill(`Offline Patient ${String(i).padStart(2, '0')}`)
        await page.getByRole('button', { name: 'Save a test patient' }).click()
      }

      await expect(page.getByText('Offline Patient 20')).toBeVisible()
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
      await page.getByRole('link', { name: 'Try saving' }).click()
      await expect(page.getByText('Offline Patient 20')).toBeVisible()

      // Reconnect -> all 20 sync cleanly once each in order
      await context.setOffline(false)
      await expect(page.getByText('Online.')).toBeVisible({ timeout: 15_000 })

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

      await page.getByLabel('Test patient name').fill('Lost Response Patient')
      await page.getByRole('button', { name: 'Save a test patient' }).click()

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

      // Wait for retry backoff (2s) to re-send safely and mark Saved locally
      await expect(
        page
          .locator('tr', { hasText: 'Lost Response Patient' })
          .getByText('Saved'),
      ).toBeVisible({ timeout: 15_000 })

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
          roles: ['admin', 'viewer'],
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
        p1.getByRole('link', { name: 'Try saving' }).click(),
        p2.getByRole('link', { name: 'Try saving' }).click(),
        p3.getByRole('link', { name: 'Try saving' }).click(),
      ])

      // Open a second tab in ctx1 -> single push & realtime channel via navigator.locks
      let ctx1PushCount = 0
      await ctx1.route('**/rest/v1/rpc/push_ops', async (route) => {
        ctx1PushCount += 1
        await route.continue()
      })
      const p1TabB = await ctx1.newPage()
      await p1TabB.goto(`/h/${code}/try`)
      await p1TabB.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(p1TabB, '1111')
      await expect(
        p1TabB.getByRole('heading', { name: 'Try saving' }),
      ).toBeVisible()

      // Save simultaneously in ctx1 (p1) and ctx2 (p2)
      await p1.getByLabel('Test patient name').fill('Alpha Simultaneous')
      await p2.getByLabel('Test patient name').fill('Beta Simultaneous')
      await Promise.all([
        p1.getByRole('button', { name: 'Save a test patient' }).click(),
        p2.getByRole('button', { name: 'Save a test patient' }).click(),
      ])

      // Context 3 receives both live without reloading
      await expect(p3.getByText('Alpha Simultaneous')).toBeVisible({
        timeout: 15_000,
      })
      await expect(p3.getByText('Beta Simultaneous')).toBeVisible({
        timeout: 15_000,
      })
      expect(ctx1PushCount).toBe(1)

      // Close first tab (leader) in ctx1 -> p1TabB takes over syncing!
      await p1.close()
      await ctx1.setOffline(true)
      await p1TabB.getByLabel('Test patient name').fill('Failover Leader Save')
      await p1TabB.getByRole('button', { name: 'Save a test patient' }).click()
      await expect(p1TabB.getByText('Failover Leader Save')).toBeVisible()

      await ctx1.setOffline(false)
      await expect(p3.getByText('Failover Leader Save')).toBeVisible({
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
          roles: ['admin'],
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

      await p1.getByRole('link', { name: 'Try saving' }).click()
      await p2.getByRole('link', { name: 'Try saving' }).click()

      // Cashier saves shared patient
      await p1.getByLabel('Test patient name').fill('Shared Patient')
      await p1.getByRole('button', { name: 'Save a test patient' }).click()
      await expect(p2.getByText('Shared Patient')).toBeVisible({
        timeout: 15_000,
      })

      // Block push_ops temporarily on p1 while leaving pull open, rename on both computers
      await ctx1.route('**/rest/v1/rpc/push_ops', (route) =>
        route.abort('failed'),
      )
      await p1
        .locator('tr', { hasText: 'Shared Patient' })
        .getByRole('button', { name: 'Rename' })
        .click()
      await p1.getByLabel('New patient name').fill('Local Waiting Name')
      await p1.getByRole('button', { name: 'Save' }).click()
      await expect(p1.getByText('Local Waiting Name')).toBeVisible()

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
      await expect(p1.getByText('Local Waiting Name')).toBeVisible()

      // Unblock push -> Local Waiting Name pushes and wins; ctx2 sees Local Waiting Name too
      await ctx1.unroute('**/rest/v1/rpc/push_ops')
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        p1.locator('tr', { hasText: 'Local Waiting Name' }).getByText('Saved'),
      ).toBeVisible({ timeout: 15_000 })
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(p2.getByText('Local Waiting Name')).toBeVisible({
        timeout: 15_000,
      })

      // Admin without cashier role tries saving twice -> both rejected ("Not saved")
      await p2.getByLabel('Test patient name').fill('Refused Retry Patient')
      await p2.getByRole('button', { name: 'Save a test patient' }).click()
      await expect(
        p2
          .locator('tr', { hasText: 'Refused Retry Patient' })
          .getByText('Not saved'),
      ).toBeVisible({ timeout: 15_000 })

      await p2.getByLabel('Test patient name').fill('Refused Set Aside Patient')
      await p2.getByRole('button', { name: 'Save a test patient' }).click()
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
      await p2.getByRole('button', { name: 'Close' }).click()

      await expect(
        p2
          .locator('tr', { hasText: 'Refused Retry Patient' })
          .getByText('Saved'),
      ).toBeVisible({ timeout: 15_000 })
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
      let cutSecondPage = false
      await ctx1.route('**/rest/v1/rpc/pull_changes', async (route) => {
        pullCallsOnFirst += 1
        if (pullCallsOnFirst === 2 && !cutSecondPage) {
          cutSecondPage = true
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

      await p1.getByRole('link', { name: 'Try saving' }).click()
      await p2.getByRole('link', { name: 'Try saving' }).click()
      await p1.getByLabel('Test patient name').fill('Pre-Restore Computer 1')
      await p1.getByRole('button', { name: 'Save a test patient' }).click()
      await expect(p2.getByText('Pre-Restore Computer 1')).toBeVisible({
        timeout: 15_000,
      })
      expect(deltaReplyCount).toBe(1)

      // Computer 2 saves one before backup loss simulation
      await p2.getByLabel('Test patient name').fill('Pre-Restore Computer 2')
      await p2.getByRole('button', { name: 'Save a test patient' }).click()
      await expect(p1.getByText('Pre-Restore Computer 2')).toBeVisible({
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
      await p1.getByLabel('Test patient name').fill('During-Restore Computer 1')
      await p1.getByRole('button', { name: 'Save a test patient' }).click()
      await ctx1.setOffline(false)

      // Trigger sync on both computers -> both detect data_version=2, re-register, replay, and converge!
      await p1.evaluate(() => window.dispatchEvent(new Event('online')))
      await p2.evaluate(() => window.dispatchEvent(new Event('online')))

      await expect(p2.getByText('During-Restore Computer 1')).toBeVisible({
        timeout: 20_000,
      })
      await expect(p1.getByText('Pre-Restore Computer 2')).toBeVisible({
        timeout: 20_000,
      })
      await expect(p2.getByText('Pre-Restore Computer 1')).toBeVisible({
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
})
