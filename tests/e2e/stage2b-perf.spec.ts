import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, test } from './helpers/artifactTest.js'
import {
  closePatientRecord,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

test.describe('Stage 2b Performance & bundle size checks (4x CPU throttling)', () => {
  test('initial JS bundle <= 300 KB gzipped and 4x-CPU timings pass on full sample hospital (~364k rows)', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000)

    // 1. Verify initial Lock Screen JS size <= 300 KB gzipped and lazy chunks are precached in sw.js
    const distDir = path.resolve('dist')
    const assetsDir = path.join(distDir, 'assets')
    expect(existsSync(assetsDir)).toBe(true)
    const indexHtml = readFileSync(path.join(distDir, 'index.html'), 'utf8')
    const staticAssetMatches = Array.from(
      indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g),
    ).map((m) => m[1])
    expect(staticAssetMatches.length).toBeGreaterThan(0)
    const uniqueStaticJs = Array.from(new Set(staticAssetMatches))
    let staticGzipBytes = 0
    for (const fileName of uniqueStaticJs) {
      staticGzipBytes += gzipSync(
        readFileSync(path.join(assetsDir, fileName)),
      ).length
    }
    expect(staticGzipBytes).toBeLessThanOrEqual(300 * 1024)

    const swText = readFileSync(path.join(distDir, 'sw.js'), 'utf8')
    for (const expectedLazyPrefix of [
      'CashierPage-',
      'PatientsPage-',
      'PharmacyRoute-',
      'StockPage-',
      'ReportsPage-',
      'SettingsPage-',
      'ComputerSetupPage-',
      'ConnectionDialog-',
    ]) {
      expect(swText).toContain(expectedLazyPrefix)
    }

    // 2. Seed full sample hospital (~364,011 rows) using mpg_seed_sample_step
    const code = `perf-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Benchmark Full Hospital',
      shortName: 'Benchmark Full',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'pharmacist', 'storekeeper', 'admin'],
          must_change_password: false,
        },
      ],
    })

    const admin = makeE2eAdminClient()
    const seedStep = async (
      step: string,
      offset: number,
      count: number,
      totalPatients = 20000,
      totalVisits = 80000,
    ) => {
      const { error } = await admin.rpc('mpg_seed_sample_step', {
        p_clinic_id: hosp.clinicId,
        p_step: step,
        p_offset: offset,
        p_count: count,
        p_total_patients: totalPatients,
        p_total_visits: totalVisits,
      })
      if (error) throw error
    }

    await seedStep('init', 0, 0)
    await seedStep('products', 0, 4000)
    for (let o = 0; o < 20000; o += 2500) await seedStep('patients', o, 2500)
    for (let o = 0; o < 80000; o += 5000) await seedStep('visits', o, 5000)
    for (let o = 0; o < 160000; o += 5000) await seedStep('bill_items', o, 5000)
    for (let o = 0; o < 100000; o += 5000) await seedStep('payments', o, 5000)

    const ctx = await browser.newContext()
    const page = await ctx.newPage()

    try {
      // Measure first-time download page load + complete onboarding first (unthrottled bulk load so benchmark tests post-download app speed cleanly)
      await page.goto(`/h/${code}/`)
      await page.getByLabel('Username').fill(hosp.staff[0].username)
      await page.getByLabel('Password').fill(hosp.staff[0].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '1357')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('1357')
      await page
        .getByRole('button', { name: 'Continue without installing' })
        .click()
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({
        timeout: 300_000,
      })

      // Engage 4x CPU throttling cleanly
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      const startProfile = async () => {
        if (process.env.E2E_PROFILE !== '1') return
        await cdp.send('Profiler.enable')
        await cdp.send('Profiler.start')
      }
      const stopProfile = async (name: string) => {
        if (process.env.E2E_PROFILE !== '1') return
        const { profile } = await cdp.send('Profiler.stop')
        writeFileSync(
          testInfo.outputPath(`${name}.cpuprofile`),
          JSON.stringify(profile),
        )
      }

      // Playwright's own search for a role reads the whole page again and again;
      // on the slowed processor that would be counted as the app's time.
      const measured = (name: string) =>
        page
          .waitForFunction((n) => n in window, name, { timeout: 20_000 })
          .catch(() => undefined)

      // A) App open (< 3000 ms) to visible Lock screen heading on full database + measure EVERY JS file needed for Lock screen
      const lockScreenJsFiles = new Set<string>()
      const onLockResponse = (res: import('@playwright/test').Response) => {
        const url = res.url()
        const idx = url.indexOf('/assets/')
        if (idx !== -1 && url.endsWith('.js')) {
          lockScreenJsFiles.add(
            url.slice(idx + '/assets/'.length).split('?')[0],
          )
        }
      }
      page.on('response', onLockResponse)
      await page.evaluate(() => {
        ;(window as unknown as { __perfReloadMark: number }).__perfReloadMark =
          performance.now()
      })
      await page.reload()
      await expect(
        page.getByRole('button', { name: /Grace Ndi/ }),
      ).toBeVisible()
      page.off('response', onLockResponse)

      expect(lockScreenJsFiles.size).toBeGreaterThan(0)
      let lockScreenGzipBytes = 0
      const lockFileSizes: string[] = []
      for (const fileName of lockScreenJsFiles) {
        for (const lazyPrefix of [
          'CashierPage-',
          'PatientsPage-',
          'PharmacyRoute-',
          'StockPage-',
          'ReportsPage-',
          'SettingsPage-',
          'ComputerSetupPage-',
          'ConnectionDialog-',
        ]) {
          expect(fileName).not.toContain(lazyPrefix)
        }
        const raw = readFileSync(path.join(assetsDir, fileName))
        const rawText = raw.toString('utf8')
        // Point 5: No Lock-screen JS bundle may pull in Zod (or op schemas using Zod)
        expect(rawText).not.toContain('ZodError')
        expect(rawText).not.toContain('_zod')
        const gz = gzipSync(raw).length
        lockScreenGzipBytes += gz
        lockFileSizes.push(`${fileName}=${(gz / 1024).toFixed(2)}KB`)
      }
      console.log(
        `[BUNDLE LOCK-SCREEN] totalGzip=${(lockScreenGzipBytes / 1024).toFixed(2)} KB (<=300) | files=[${lockFileSizes.join(', ')}]`,
      )
      expect(lockScreenGzipBytes).toBeLessThanOrEqual(300 * 1024)

      const openMs = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as
          PerformanceNavigationTiming | undefined
        return nav ? performance.now() - nav.startTime : performance.now()
      })

      // B) Unlock in < 300 ms after 4th digit of PIN
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      const pinInput = page.locator('[data-slot="pin-field"] input').first()
      await pinInput.fill('135')
      await page.evaluate(() => {
        const win = window as unknown as { __unlockMs?: number }
        const input = document.querySelector<HTMLInputElement>(
          '[data-slot="pin-field"] input',
        )
        input?.addEventListener(
          'keydown',
          (ev) => {
            const start = ev.timeStamp
            const obs = new MutationObserver(() => {
              if (
                document.querySelector('h1')?.textContent?.trim() === 'Cashier'
              ) {
                obs.disconnect()
                requestAnimationFrame(() => {
                  win.__unlockMs = performance.now() - start
                })
              }
            })
            obs.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            })
          },
          { once: true },
        )
      })
      await startProfile()
      await pinInput.press('7')
      await measured('__unlockMs')
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible({
        timeout: 10_000,
      })
      const unlockMs = await page.evaluate(
        () => (window as unknown as { __unlockMs?: number }).__unlockMs ?? 9999,
      )

      await stopProfile('unlock')

      // C) Screen switch in < 300 ms (Cashier -> Patients)
      await page.evaluate(() => {
        const win = window as unknown as { __screenSwitchMs?: number }
        const link = Array.from(document.querySelectorAll('a')).find(
          (a) => a.textContent?.trim() === 'Patients',
        )
        link?.addEventListener(
          'click',
          (ev) => {
            const start = ev.timeStamp
            const obs = new MutationObserver(() => {
              if (
                document.querySelector('h1')?.textContent?.trim() === 'Patients'
              ) {
                obs.disconnect()
                requestAnimationFrame(() => {
                  win.__screenSwitchMs = performance.now() - start
                })
              }
            })
            obs.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            })
          },
          { once: true },
        )
      })
      await page.getByRole('link', { name: 'Patients' }).click()
      await measured('__screenSwitchMs')
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
      const screenSwitchMs = await page.evaluate(
        () =>
          (window as unknown as { __screenSwitchMs?: number })
            .__screenSwitchMs ?? 9999,
      )

      // D) Local save shows in < 200 ms on 4x CPU (Patients -> New patient -> Save patient)
      await page.getByRole('button', { name: /New patient/ }).click()
      await expect(
        page.getByRole('heading', { name: 'New patient' }),
      ).toBeVisible()
      await page.getByLabel('Full name').fill('Benchmark Quick Save')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByLabel('Age', { exact: true }).fill('30')
      await page.evaluate(() => {
        const win = window as unknown as { __saveMs?: number }
        const btn = Array.from(document.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save patient'),
        )
        btn?.addEventListener(
          'click',
          (ev) => {
            const start = ev.timeStamp
            const obs = new MutationObserver(() => {
              if (
                Array.from(document.querySelectorAll('h1, h2, h3')).some(
                  (h) => h.textContent?.trim() === 'Benchmark Quick Save',
                )
              ) {
                obs.disconnect()
                requestAnimationFrame(() => {
                  win.__saveMs = performance.now() - start
                })
              }
            })
            obs.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            })
          },
          { once: true },
        )
      })
      await startProfile()
      await page.getByRole('button', { name: /Save patient/ }).click()
      await measured('__saveMs')
      await expect(
        page.getByRole('heading', { name: 'Benchmark Quick Save' }),
      ).toBeVisible()
      const saveMs = await page.evaluate(
        () => (window as unknown as { __saveMs?: number }).__saveMs ?? 9999,
      )

      await stopProfile('save')

      await expect(page.getByText('Waiting', { exact: true })).toHaveCount(0, {
        timeout: 30_000,
      })

      await closePatientRecord(page)
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()

      // Search speed on 20k patients (< 100 ms under 4x CPU)
      const searchBox = page.getByPlaceholder('Name, patient number or phone')
      await searchBox.fill('1954')
      await expect(
        page.locator('tr', { hasText: 'Sample Patient 19542' }),
      ).toBeVisible()
      await page.evaluate(() => {
        const win = window as unknown as { __searchMs?: number }
        const input = document.querySelector<HTMLInputElement>(
          'input[placeholder="Name, patient number or phone"]',
        )
        input?.addEventListener(
          'keydown',
          (ev) => {
            const start = ev.timeStamp
            const obs = new MutationObserver(() => {
              const tbl = document.querySelector('table')
              const rows = tbl?.querySelectorAll('tbody tr')
              if (
                rows &&
                rows.length === 1 &&
                tbl?.textContent?.includes('Sample Patient 19542')
              ) {
                obs.disconnect()
                requestAnimationFrame(() => {
                  win.__searchMs = performance.now() - start
                })
              }
            })
            obs.observe(document.body, {
              childList: true,
              subtree: true,
              characterData: true,
            })
          },
          { once: true },
        )
      })
      await searchBox.press('2')
      await expect(page.locator('table tbody tr')).toHaveCount(1)
      await expect(
        page.locator('tr', { hasText: 'Sample Patient 19542' }),
      ).toBeVisible()
      const searchMs = await page.evaluate(
        () => (window as unknown as { __searchMs?: number }).__searchMs ?? 9999,
      )
      await searchBox.fill('')
      await expect(page.getByText('Benchmark Quick Save').first()).toBeVisible()
      await page.waitForTimeout(250)

      // E) Receiving 1,000 changes never freezes page > 100 ms under 4x CPU
      await startProfile()
      await page.evaluate(() => {
        const win = window as unknown as {
          __maxFrameGapMs: number
          __rafRunning: boolean
        }
        win.__maxFrameGapMs = 0
        win.__rafRunning = true
        let prev = performance.now()
        const tick = (now: number) => {
          const delta = now - prev
          if (delta > win.__maxFrameGapMs) win.__maxFrameGapMs = delta
          prev = now
          if (win.__rafRunning) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })

      const { data: clinicRow, error: clinicFetchErr } = await admin
        .from('clinics')
        .select('last_seq')
        .eq('id', hosp.clinicId)
        .single()
      if (clinicFetchErr) throw clinicFetchErr
      const baseSeq = Number(clinicRow?.last_seq ?? 365000)
      const nowBaseMs = Date.now() + 10_000
      const batch1k = Array.from({ length: 1000 }, (_, i) => ({
        id: randomUUID(),
        clinic_id: hosp.clinicId,
        patient_number: `P-${900000 + i}`,
        full_name: `Incoming 1k #${i}`,
        sex: 'unknown',
        created_by: hosp.staff[0].staffId,
        created_at: new Date(nowBaseMs + i * 10).toISOString(),
        seq: baseSeq + 1 + i,
      }))
      for (let off = 0; off < batch1k.length; off += 500) {
        const { error: insErr } = await admin
          .from('patients')
          .insert(batch1k.slice(off, off + 500))
        if (insErr) throw insErr
      }
      const { error: updErr } = await admin
        .from('clinics')
        .update({ last_seq: baseSeq + 1000 })
        .eq('id', hosp.clinicId)
      if (updErr) throw updErr
      const arrivedPromise = page.evaluate(() => {
        return new Promise<void>((resolve, reject) => {
          const check = () =>
            Boolean(
              document
                .querySelector('table')
                ?.textContent?.includes('Incoming 1k #999'),
            )
          if (check()) {
            resolve()
            return
          }
          const timer = setTimeout(() => {
            obs.disconnect()
            reject(new Error('Timed out waiting for Incoming 1k #999'))
          }, 30_000)
          const obs = new MutationObserver(() => {
            if (check()) {
              clearTimeout(timer)
              obs.disconnect()
              requestAnimationFrame(() => resolve())
            }
          })
          obs.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
          })
        })
      })
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'))
      })
      await arrivedPromise

      const maxFrameGapMs = await page.evaluate(() => {
        const win = window as unknown as {
          __maxFrameGapMs: number
          __rafRunning: boolean
        }
        win.__rafRunning = false
        return win.__maxFrameGapMs
      })
      await expect(page.getByText('Incoming 1k #999')).toBeVisible()
      await stopProfile('incoming-1k')

      console.log(
        `[4x CPU FULL 364K] open=${openMs.toFixed(1)}ms (<3000) | unlock=${unlockMs.toFixed(1)}ms (<300) | save=${saveMs.toFixed(1)}ms (<200) | search=${searchMs.toFixed(1)}ms (<100) | nav=${screenSwitchMs.toFixed(1)}ms (<300) | maxFrame1k=${maxFrameGapMs.toFixed(1)}ms (<100)`,
      )

      expect(openMs).toBeLessThan(3000)
      expect(unlockMs).toBeLessThan(300)
      expect(saveMs).toBeLessThan(200)
      expect(searchMs).toBeLessThan(100)
      expect(screenSwitchMs).toBeLessThan(300)
      expect(maxFrameGapMs).toBeLessThan(100)
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
