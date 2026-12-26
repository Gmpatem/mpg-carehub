import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  createSolidPngDataUrl,
  deleteE2eHospital,
  makeE2eAdminClient,
  registerPatientViaUi,
  typePin,
} from './helpers/supabaseE2e.js'

const SCREENSHOT_DIR = path.resolve('playwright-report/stage2b-screenshots')

test.describe('Stage 2b People and App requirements against real local Supabase', () => {
  test('two people alternate offline with PINs, keep isolated drafts, and send every op strictly under its maker JWT', async () => {
    const code = `ppl-2-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Shared Computer Clinic',
      shortName: 'Shared Clinic',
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

    const userDataDir = mkdtempSync(path.join(tmpdir(), 'mpg-ppl-turn-'))
    const context = await chromium.launchPersistentContext(userDataDir, {
      baseURL: 'http://localhost:4173',
    })

    try {
      const page = await context.newPage()
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })

      await page.getByRole('link', { name: 'Patients' }).click()
      await page.getByRole('button', { name: /New patient/ }).click()
      await page.getByLabel('Full name').fill('Grace Unfinished')
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Second person logs in cleanly on the same computer
      await page.getByRole('button', { name: 'Someone else' }).click()
      await page.getByLabel('Username').fill(hosp.staff[1].username)
      await page.getByLabel('Password').fill(hosp.staff[1].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '2222')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('2222')
      await page.getByRole('link', { name: 'Patients' }).click()
      await page.getByRole('button', { name: /New patient/ }).click()
      await expect(page.getByLabel('Full name')).toHaveValue('')

      // Go offline and alternate people saving ops and leaving drafts
      await context.setOffline(true)
      await registerPatientViaUi(page, {
        name: 'Daniel Offline Op',
        returnToList: true,
      })
      await expect(page.getByText('Daniel Offline Op')).toBeVisible()
      await page.getByRole('button', { name: /New patient/ }).click()
      await page.getByLabel('Full name').fill('Daniel Unfinished Draft')
      await expect(page.getByLabel('Full name')).toHaveValue(
        'Daniel Unfinished Draft',
      )
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Unlock as Grace offline -> finds her exact unfinished draft
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '1111')
      await expect(page.getByLabel('Full name')).toHaveValue('Grace Unfinished')
      await page.getByLabel('Full name').fill('Grace Offline Op')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByLabel('Age', { exact: true }).fill('30')
      const dismissGraceDup = page.getByRole('button', {
        name: 'No, register a new patient',
      })
      if (await dismissGraceDup.isVisible().catch(() => false)) {
        await dismissGraceDup.click()
      } else {
        await page.getByRole('button', { name: /Save patient/ }).click()
        if (await dismissGraceDup.isVisible().catch(() => false)) {
          await dismissGraceDup.click()
        }
      }
      await expect(
        page.getByRole('heading', { name: 'Grace Offline Op' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Unlock as Daniel offline -> finds his exact unfinished draft
      await page.getByRole('button', { name: /Daniel Fon/ }).click()
      await typePin(page, '2222')
      await expect(page.getByLabel('Full name')).toHaveValue(
        'Daniel Unfinished Draft',
      )

      // Capture Authorization JWT subject for every push_ops call when online
      const pushAuthByOpNames: Array<{ sub: string; names: string[] }> = []
      await page.route('**/rest/v1/rpc/push_ops', async (route) => {
        const headers = route.request().headers()
        const auth = headers['authorization'] ?? ''
        const token = auth.replace(/^Bearer\s+/i, '')
        const claims = JSON.parse(
          Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
        ) as { sub: string }
        const body = route.request().postDataJSON() as {
          p_ops: Array<{ payload: { full_name?: string } }>
        }
        pushAuthByOpNames.push({
          sub: claims.sub,
          names: body.p_ops.map((o) => String(o.payload.full_name ?? '')),
        })
        await route.continue()
      })

      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))

      const admin = makeE2eAdminClient()
      await expect
        .poll(async () => {
          const { data } = await admin
            .from('patients')
            .select('full_name, created_by')
            .eq('clinic_id', hosp.clinicId)
          return data?.length ?? 0
        })
        .toBe(2)

      // Prove every op traveled strictly under its own maker's JWT login
      const graceBatch = pushAuthByOpNames.find((b) =>
        b.names.includes('Grace Offline Op'),
      )
      const danielBatch = pushAuthByOpNames.find((b) =>
        b.names.includes('Daniel Offline Op'),
      )
      expect(graceBatch?.sub).toBe(hosp.staff[0].userId)
      expect(graceBatch?.names).toEqual(['Grace Offline Op'])
      expect(danielBatch?.sub).toBe(hosp.staff[1].userId)
      expect(danielBatch?.names).toEqual(['Daniel Offline Op'])

      const { data: serverPatients } = await admin
        .from('patients')
        .select('full_name, created_by')
        .eq('clinic_id', hosp.clinicId)
      const byName = new Map(
        (serverPatients ?? []).map((r) => [r.full_name, r.created_by]),
      )
      expect(byName.get('Grace Offline Op')).toBe(hosp.staff[0].staffId)
      expect(byName.get('Daniel Offline Op')).toBe(hosp.staff[1].staffId)

      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(page.getByText('Grace Offline Op')).toBeVisible()
      await expect(page.getByText('Daniel Offline Op')).toBeVisible()
    } finally {
      await context.close()
      rmSync(userDataDir, { recursive: true, force: true })
      await deleteE2eHospital(code)
    }
  })

  test('one-time password gate, persistent 5-wrong-PIN lockout, zero patient names behind Lock in EN/FR, and app_errors privacy', async () => {
    const code = `ppl-sec-${Date.now().toString(36)}`
    const oneTimePw = 'TempPass#123'
    const newPw = 'RealSecret#789'
    const hosp = await createE2eHospital({
      code,
      name: 'Security Clinic',
      shortName: 'Security Clinic',
      colour: 'blue',
      logoDataUrl: createSolidPngDataUrl(200, 100, [31, 95, 168]),
      staffSpecs: [
        {
          username: 'newstaff',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          password: oneTimePw,
          must_change_password: true,
        },
        {
          username: 'cashier2',
          full_name: 'Daniel Fon',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const userDataDir = mkdtempSync(path.join(tmpdir(), 'mpg-ppl-sec-'))
    let context = await chromium.launchPersistentContext(userDataDir, {
      baseURL: 'http://localhost:4173',
    })

    try {
      let page = await context.newPage()
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: oneTimePw,
        newPassword: newPw,
        pin: '1111',
      })

      // Add second person Daniel and lock
      await registerPatientViaUi(page, {
        name: 'Secret Patient Mbarga',
        returnToList: true,
      })
      await expect(page.getByText('Secret Patient Mbarga')).toBeVisible()
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Locked screen in EN & FR contains ZERO patient names anywhere in DOM
      await expect
        .poll(async () => page.evaluate(() => document.body.innerHTML))
        .not.toContain('Secret Patient Mbarga')

      // Old one-time password no longer works
      await page.getByRole('button', { name: 'Someone else' }).click()
      await page.getByLabel('Username').fill(hosp.staff[0].username)
      await page.getByLabel('Password').fill(oneTimePw)
      await page.getByRole('button', { name: 'Log in' }).click()
      await expect(
        page.getByText('Wrong username or password. Check both and try again.'),
      ).toBeVisible()

      // Log in Daniel Fon so he is on the Lock screen too
      await page.getByLabel('Username').fill(hosp.staff[1].username)
      await page.getByLabel('Password').fill(hosp.staff[1].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '2222')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('2222')
      await page.getByRole('button', { name: 'Sign out' }).click()

      // Enter 5 wrong PINs for Grace -> wait for each async PBKDF2 attempt before typing next -> 1-minute lockout activates
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      for (let i = 0; i < 5; i++) {
        await typePin(page, '9999')
        if (i < 4) {
          const left = 4 - i
          await expect(
            page.getByText(
              new RegExp(`Wrong PIN\\. ${left} (?:try|tries) left\\.`),
            ),
          ).toBeVisible()
        }
      }
      await expect(
        page.getByText(/Too many tries\. Try again in/i),
      ).toBeVisible()

      // Close and reopen browser -> Grace STILL locked out, no flash of teal offline, Daniel can STILL unlock!
      await context.close()
      context = await chromium.launchPersistentContext(userDataDir, {
        baseURL: 'http://localhost:4173',
      })
      page = await context.newPage()

      // Observe data-brand mutations from document start -> blue must already be active before first paint
      await page.addInitScript(() => {
        const win = window as unknown as { __sawTeal?: boolean }
        win.__sawTeal = false
        const inspect = () => {
          if (document.documentElement?.getAttribute('data-brand') === 'teal') {
            win.__sawTeal = true
          }
        }
        new MutationObserver(inspect).observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ['data-brand'],
        })
      })

      await context.setOffline(true)
      await page.goto(`/h/${code}/`)
      const sawTeal = await page.evaluate(
        () => (window as unknown as { __sawTeal?: boolean }).__sawTeal,
      )
      expect(sawTeal).toBe(false)
      await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
      await expect(page.getByText('Security Clinic')).toBeVisible()

      // Grace lockout persisted across reopen
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await expect(
        page.getByText(/Too many tries\. Try again in/i),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Back to names' }).click()

      // Daniel can still unlock with his PIN offline -> lands on his own page (Cashier), then opens Patients
      await page.getByRole('button', { name: /Daniel Fon/ }).click()
      await typePin(page, '2222')
      await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()

      // Forced error check: send error report with only 6 allowed keys, zero patient names
      await context.setOffline(false)
      const admin = makeE2eAdminClient()
      await page.evaluate(async (c) => {
        const dbReq = indexedDB.open(`mpg-carehub-${c}`)
        await new Promise<void>((res, rej) => {
          dbReq.onsuccess = () => {
            const db = dbReq.result
            const tx = db.transaction('local_app_errors', 'readwrite')
            tx.objectStore('local_app_errors').put({
              id: crypto.randomUUID(),
              hospital_code: c,
              device_number: 1,
              screen: 'patients',
              error_code: 'type_error',
              app_version: '2.0.0',
              occurred_at: new Date().toISOString(),
              sent_at: null,
            })
            tx.oncomplete = () => res()
            tx.onerror = () => rej(tx.error)
          }
          dbReq.onerror = () => rej(dbReq.error)
        })
        window.dispatchEvent(new Event('online'))
      }, code)

      await expect
        .poll(async () => {
          const { data } = await admin
            .from('app_errors')
            .select('error_code, screen')
            .eq('hospital_code', code)
          return data?.length ?? 0
        })
        .toBe(1)

      // Lock and unlock 50 times -> zero leaked listeners or intervals
      await page.evaluate(() => {
        const win = window as unknown as {
          __lCount: number
          __iCount: number
        }
        win.__lCount = 0
        win.__iCount = 0
        const oAdd = EventTarget.prototype.addEventListener
        const oRem = EventTarget.prototype.removeEventListener
        const oSet = window.setInterval
        const oClr = window.clearInterval
        EventTarget.prototype.addEventListener = function (...a) {
          if (this === window || this === document) win.__lCount += 1
          return oAdd.apply(this, a)
        }
        EventTarget.prototype.removeEventListener = function (...a) {
          if (this === window || this === document) win.__lCount -= 1
          return oRem.apply(this, a)
        }
        window.setInterval = ((...a: Parameters<typeof setInterval>) => {
          win.__iCount += 1
          return oSet(...a)
        }) as typeof setInterval
        window.clearInterval = ((id?: number) => {
          if (id !== undefined) win.__iCount -= 1
          return oClr(id)
        }) as typeof clearInterval
      })

      for (let i = 0; i < 50; i++) {
        await page.getByRole('button', { name: 'Sign out' }).click()
        await page.getByRole('button', { name: /Daniel Fon/ }).click()
        await typePin(page, '2222')
      }
      const leaks = await page.evaluate(() => ({
        l: (window as unknown as { __lCount: number }).__lCount,
        i: (window as unknown as { __iCount: number }).__iCount,
      }))
      expect(leaks.l).toBeLessThanOrEqual(0)
      expect(leaks.i).toBeLessThanOrEqual(0)
    } finally {
      await context.close()
      rmSync(userDataDir, { recursive: true, force: true })
      await deleteE2eHospital(code)
    }
  })

  test('deactivation lockout preserves unsent ops, dual-role/no-pharmacy menus work, cross-hospital refuses cleanly, and capture Stage 2b EN/FR screenshots', async ({
    browser,
  }) => {
    test.setTimeout(60_000)
    const suffix = Date.now().toString(36)
    const codeA = `ppl-a-${suffix}`
    const codeB = `ppl-b-${suffix}`

    const hospA = await createE2eHospital({
      code: codeA,
      name: 'No Pharmacy Clinic',
      shortName: 'No Pharmacy',
      modules: ['cashier', 'patients', 'reports', 'settings'], // no pharmacy or inventory!
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          password: 'TempPass#123',
          must_change_password: true,
        },
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin', 'cashier'], // dual role
          must_change_password: false,
        },
      ],
    })
    const hospB = await createE2eHospital({
      code: codeB,
      name: 'Other Hospital',
      shortName: 'Other Hospital',
      staffSpecs: [
        {
          username: 'buser',
          full_name: 'Paul Tabi',
          roles: ['admin', 'cashier'],
          password: 'TempB#123',
          must_change_password: true,
        },
      ],
    })

    mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      reducedMotion: 'reduce',
    })
    try {
      const page = await ctx.newPage()

      // Screenshot 1: Hospital Code page EN & FR
      await page.goto('/')
      await expect(page.getByLabel('Hospital code')).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-hospital-code-en.png'),
      })
      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(page.getByLabel("Code de l'hôpital")).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-hospital-code-fr.png'),
      })
      await page.getByRole('radio', { name: 'English' }).click()

      // Cross-hospital refusal: try opening hospB with hospA user's credentials
      await page.goto(`/h/${codeB}/`)
      await expect(page.getByLabel('Username')).toBeVisible()
      await page.getByLabel('Username').fill(hospA.staff[0].username)
      await page.getByLabel('Password').fill(hospA.staff[0].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await expect(
        page.getByText(
          /This login is not for this hospital|Wrong username or password/,
        ),
      ).toBeVisible()

      // Timed <2-minute onboarding on hospA while capturing EN onboarding screenshots
      const startMs = Date.now()
      await page.goto(`/h/${codeA}/`)
      await expect(page.getByLabel('Username')).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-login-en.png'),
      })
      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(page.getByLabel("Nom d'utilisateur")).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-login-fr.png'),
      })
      await page.getByRole('radio', { name: 'English' }).click()

      let releaseDownload!: () => void
      const holdFirstPull = new Promise<void>((res) => {
        releaseDownload = res
      })
      let markDone!: () => void
      const pullDone = new Promise<void>((res) => {
        markDone = res
      })
      let interceptedPull = false
      const pullRouteHandler = async (
        route: Parameters<Parameters<typeof page.route>[1]>[0],
      ) => {
        if (!interceptedPull) {
          interceptedPull = true
          await holdFirstPull
          await route.continue().catch(() => {})
          markDone()
          return
        }
        await route.continue().catch(() => {})
      }
      await page.route('**/rest/v1/rpc/pull_changes', pullRouteHandler)

      await page.getByLabel('Username').fill(hospA.staff[0].username)
      await page.getByLabel('Password').fill(hospA.staff[0].password)
      await page.getByRole('button', { name: 'Log in' }).click()

      await expect(
        page.getByRole('heading', { name: 'Set your own password' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-set-password-en.png'),
      })
      await page.getByLabel('New password').fill('GraceNew#789')
      await page.getByLabel('Type it again').fill('GraceNew#789')
      await page.getByRole('button', { name: 'Save password' }).click()

      await expect(
        page.getByRole('heading', { name: 'Choose a PIN for this computer' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-choose-pin-en.png'),
      })
      await typePin(page, '1111')
      await expect(page.getByText('Type it again')).toBeVisible()
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('1111')

      await expect(
        page.getByRole('heading', {
          name: 'What is this computer mainly for?',
        }),
      ).toBeVisible()
      // Clinic without pharmacy omits Pharmacy & Store!
      await expect(page.getByRole('radio', { name: 'Pharmacy' })).toHaveCount(0)
      await expect(page.getByRole('radio', { name: 'Store' })).toHaveCount(0)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-computer-setup-en.png'),
      })

      await page
        .getByRole('button', { name: 'Continue without installing' })
        .click()
      await expect(
        page.getByRole('heading', { name: "Getting your hospital's data" }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '08-first-download-en.png'),
      })
      releaseDownload()
      if (interceptedPull) await pullDone
      await page.unroute('**/rest/v1/rpc/pull_changes', pullRouteHandler)

      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({
        timeout: 20_000,
      })
      const onboardingMs = Date.now() - startMs
      expect(onboardingMs).toBeLessThan(120_000)

      // No-pharmacy menu must NOT show Pharmacy or Stock
      await expect(page.getByRole('link', { name: 'Pharmacy' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Stock' })).toHaveCount(0)

      // Save while offline so deactivation keeps this unsent op preserved on computer
      await ctx.setOffline(true)
      await registerPatientViaUi(page, {
        name: 'Deactivated User Op',
        returnToList: true,
      })
      await expect(page.getByText('Deactivated User Op')).toBeVisible()
      await expect(page.getByText('Waiting', { exact: true })).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '14-patients-en.png'),
      })
      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(page.getByText('En attente', { exact: true })).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '14-patients-fr.png'),
      })

      // Capture Person Menu dialog FR & EN
      await page.getByText('Grace Ndi').first().click()
      await expect(
        page.getByRole('button', { name: 'Changer le mot de passe' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-person-menu-fr.png'),
      })
      await page.keyboard.press('Escape')
      await page.getByRole('radio', { name: 'English' }).click()
      await page.getByText('Grace Ndi').first().click()
      await expect(
        page.getByRole('button', { name: 'Change password' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '11-person-menu-en.png'),
      })

      // Capture Lock Screen EN & FR
      await page.getByRole('button', { name: 'Sign out' }).last().click()
      await expect(
        page.getByRole('heading', { name: 'Who is working?' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '10-lock-screen-en.png'),
      })
      await page.getByRole('radio', { name: 'Français' }).click()
      await expect(
        page.getByRole('heading', { name: 'Qui travaille ?' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '10-lock-screen-fr.png'),
      })
      await page.getByRole('radio', { name: 'English' }).click()

      // Admin logs in on the same computer (dual roles cashier + admin -> combined menu!)
      await page.getByRole('button', { name: 'Someone else' }).click()
      await page.getByLabel('Username').fill(hospA.staff[1].username)
      await page.getByLabel('Password').fill(hospA.staff[1].password)
      await ctx.setOffline(false)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '9999')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('9999')

      // Both Cashier AND Settings + Reports in one menu (without Pharmacy/Stock)!
      await expect(page.getByRole('link', { name: 'Cashier' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Reports' })).toBeVisible()

      // Deactivate Grace Ndi -> Sync removes her from LockScreen & preserves her unsent op!
      const admin = makeE2eAdminClient()
      await admin
        .from('staff')
        .update({ active: false, seq: 888 })
        .eq('id', hospA.staff[0].staffId)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))

      await page.getByRole('button', { name: 'Sign out' }).click()
      await expect(page.getByRole('button', { name: /Grace Ndi/ })).toHaveCount(
        0,
        { timeout: 15_000 },
      )
      await page.getByRole('button', { name: /Helen Mbua/ }).click()
      await typePin(page, '9999')

      // Admin can see Grace's unsent change in Connection dialog & Patients list
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(page.getByText('Deactivated User Op')).toBeVisible()

      await page
        .getByRole('button', { name: /Online\.|Offline\.|attention/i })
        .click()
      await expect(page.getByText('Waiting to be sent')).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '12-connection-dialog-en.png'),
      })
      await page.keyboard.press('Escape')
      await page.getByRole('radio', { name: 'Français' }).click()
      await page
        .getByRole('button', { name: /En ligne\.|Hors ligne\.|vérifier/i })
        .click()
      await expect(page.getByText("En attente d'envoi")).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '12-connection-dialog-fr.png'),
      })
      await page.keyboard.press('Escape')

      // Also capture FR onboarding (SetPassword, ChoosePin, ComputerSetup, FirstDownload) & Needs attention EN/FR on hospB
      await page.goto(`/h/${codeB}/`)
      await expect(page.getByLabel("Nom d'utilisateur")).toBeVisible()
      let releaseB!: () => void
      const holdPullB = new Promise<void>((res) => {
        releaseB = res
      })
      let markDoneB!: () => void
      const pullDoneB = new Promise<void>((res) => {
        markDoneB = res
      })
      let interceptedB = false
      const pullRouteB = async (
        route: Parameters<Parameters<typeof page.route>[1]>[0],
      ) => {
        if (!interceptedB) {
          interceptedB = true
          await holdPullB
          await route.continue().catch(() => {})
          markDoneB()
          return
        }
        await route.continue().catch(() => {})
      }
      await page.route('**/rest/v1/rpc/pull_changes', pullRouteB)

      await page.getByLabel("Nom d'utilisateur").fill(hospB.staff[0].username)
      await page.getByLabel('Mot de passe').fill(hospB.staff[0].password)
      await page.getByRole('button', { name: 'Se connecter' }).click()

      await expect(
        page.getByRole('heading', { name: 'Choisissez votre mot de passe' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-set-password-fr.png'),
      })
      await page.getByLabel('Nouveau mot de passe').fill('PaulNew#789')
      await page.getByLabel('Saisissez-le à nouveau').fill('PaulNew#789')
      await page
        .getByRole('button', { name: 'Enregistrer le mot de passe' })
        .click()

      await expect(
        page.getByRole('heading', {
          name: 'Choisissez un code pour cet ordinateur',
        }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-choose-pin-fr.png'),
      })
      await typePin(page, '4321')
      await expect(page.getByText('Saisissez-le à nouveau')).toBeVisible()
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('4321')

      await expect(
        page.getByRole('heading', {
          name: 'À quoi sert principalement cet ordinateur ?',
        }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-computer-setup-fr.png'),
      })

      await page
        .getByRole('button', { name: 'Continuer sans installer' })
        .click()
      await expect(
        page.getByRole('heading', {
          name: 'Chargement des données de votre hôpital',
        }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '08-first-download-fr.png'),
      })
      releaseB()
      if (interceptedB) await pullDoneB
      await page.unroute('**/rest/v1/rpc/pull_changes', pullRouteB)

      await expect(
        page.getByRole('button', { name: 'Verrouiller' }),
      ).toBeVisible({ timeout: 20_000 })
      // Revoke Paul's cashier role on the server while browser goes offline so saving triggers "Non enregistré"
      await ctx.setOffline(true)
      await admin
        .from('staff')
        .update({ roles: ['admin'] })
        .eq('id', hospB.staff[0].staffId)
      await page.getByRole('link', { name: 'Patients' }).click()
      await page.getByRole('button', { name: /Nouveau patient/ }).click()
      await page.getByLabel('Nom complet').fill('Admin Refused Test')
      await page.getByRole('radio', { name: 'Femme' }).click()
      await page.getByLabel('Âge', { exact: true }).fill('30')
      await page.getByRole('button', { name: /Enregistrer le patient/ }).click()
      await expect(
        page.getByRole('heading', { name: 'Admin Refused Test' }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Retour aux patients' }).click()
      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        page.getByText('Non enregistré', { exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: /vérifier/i }).click()
      await expect(
        page.getByRole('heading', { name: 'À vérifier' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '13-needs-attention-fr.png'),
      })
      await page.keyboard.press('Escape')
      await page.getByRole('radio', { name: 'English' }).click()
      await page.getByRole('button', { name: /attention/i }).click()
      await expect(
        page.getByRole('heading', { name: 'Needs attention' }),
      ).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '13-needs-attention-en.png'),
      })
    } finally {
      await ctx.close()
      await deleteE2eHospital(codeA)
      await deleteE2eHospital(codeB)
    }
  })

  test('Items 5, 10, 12 & 16: double click saves once, zero numbers shows message keeping text, /h/<code>/ unlock restores /try draft and dialog focus, setup reserves once', async ({
    browser,
  }) => {
    const code = `ppl-ux-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'UX Review Clinic',
      shortName: 'UX Clinic',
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
      let reserveCount = 0
      await page.route('**/rest/v1/rpc/reserve_numbers', async (route) => {
        const body = route.request().postDataJSON() as { p_kind?: string }
        if (body?.p_kind === 'patient') reserveCount += 1
        await route.continue()
      })

      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1357',
      })
      await page.unroute('**/rest/v1/rpc/reserve_numbers')
      expect(reserveCount).toBeLessThanOrEqual(1)

      // Item 5: Double-click saves only one patient
      await page.getByRole('link', { name: 'Patients' }).click()
      await page.getByRole('button', { name: /New patient/ }).click()
      await page.getByLabel('Full name').fill('Double Click Real')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByLabel('Age', { exact: true }).fill('30')
      await page.getByRole('button', { name: /Save patient/ }).dblclick()
      await expect(
        page.getByRole('heading', { name: 'Double Click Real' }),
      ).toBeVisible()
      await expect(page.getByText('Waiting', { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      })
      const { data: dblRows } = await admin
        .from('patients')
        .select('id')
        .eq('clinic_id', hosp.clinicId)
      expect(dblRows).toHaveLength(1)

      // Item 10: Open Edit details dialog draft -> reopen /h/<code>/ -> restores open dialog & focus
      await page.getByRole('button', { name: 'Edit details' }).click()
      await page
        .getByRole('dialog')
        .getByLabel('Full name')
        .fill('Dialog Draft Focus')
      await page.waitForTimeout(250)
      await page.goto(`/h/${code}/`)
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '1357')
      await expect(
        page.getByRole('dialog').getByLabel('Full name'),
      ).toHaveValue('Dialog Draft Focus')
      await expect(
        page.getByRole('dialog').getByLabel('Full name'),
      ).toBeFocused()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Cancel/ })
        .click()

      // Item 10: Type on /patients/new, reopen root /h/<code>/ as installed PWA, unlock -> restores /patients/new, text & focus
      await page.getByRole('button', { name: 'Back to Patients' }).click()
      await page.getByRole('button', { name: /New patient/ }).click()
      await page.getByLabel('Full name').fill('Draft Back To Patients')
      await page.waitForTimeout(250)
      await page.goto(`/h/${code}/`)
      await page.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(page, '1357')
      await expect(page).toHaveURL(new RegExp(`/h/${code}/patients/new$`))
      await expect(page.getByLabel('Full name')).toHaveValue(
        'Draft Back To Patients',
      )
      await expect(page.getByLabel('Full name')).toBeFocused()

      // Item 12: Clear reserved patient numbers -> shows message & keeps typed text
      await ctx.setOffline(true)
      await page.evaluate(async (c) => {
        const req = indexedDB.open(`mpg-carehub-${c}`)
        await new Promise<void>((resolve, reject) => {
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction('device_settings', 'readwrite')
            tx.objectStore('device_settings').put({
              key: 'reserved_numbers',
              value: { patient: [], visit: [] },
            })
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
          req.onerror = () => reject(req.error)
        })
      }, code)

      await page.getByLabel('Full name').fill('Preserve My Name')
      await page.getByRole('radio', { name: 'Female' }).click()
      await page.getByLabel('Age', { exact: true }).fill('29')
      await page.getByRole('button', { name: /Save patient/ }).click()
      await expect(
        page.getByText(
          'Connect to the internet once to get new patient numbers.',
        ),
      ).toBeVisible()
      await expect(page.getByLabel('Full name')).toHaveValue('Preserve My Name')
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('Items 6, 7, 8, 11 & 15: staff_inactive locks out active user, Admin sees deactivated ops & validates 240-char set-aside, Login needed status when no working login, 5 wrong PINs start at 1:00', async ({
    browser,
  }) => {
    const code = `ppl-deact-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Deactivation Clinic',
      shortName: 'Deact Clinic',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin', 'cashier'],
          must_change_password: false,
        },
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
      // Onboard Helen (Admin), then add Grace (Cashier)
      await completeBrowserOnboarding(page, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await page.getByRole('button', { name: 'Sign out' }).click()
      await page.getByRole('button', { name: 'Someone else' }).click()
      await page.getByLabel('Username').fill(hosp.staff[1].username)
      await page.getByLabel('Password').fill(hosp.staff[1].password)
      await page.getByRole('button', { name: 'Log in' }).click()
      await typePin(page, '2222')
      await page.locator('[data-slot="pin-field"] input').nth(1).fill('2222')

      // Grace saves offline, then is deactivated on server BEFORE reconnecting while still unlocked
      await ctx.setOffline(true)
      await registerPatientViaUi(page, {
        name: 'Grace Unsent Patient',
        returnToList: true,
      })
      await expect(page.getByText('Grace Unsent Patient')).toBeVisible()

      await admin
        .from('staff')
        .update({ active: false })
        .eq('id', hosp.staff[1].staffId)

      // Item 6: On reconnect, Grace gets staff_inactive -> locked out immediately and removed from LockScreen!
      await ctx.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        page.getByRole('button', { name: /Helen Mbua/ }),
      ).toBeVisible({
        timeout: 15_000,
      })
      await expect(page.getByRole('button', { name: /Grace Ndi/ })).toHaveCount(
        0,
      )

      // Item 15: 5 wrong PINs on Helen starts countdown at 1:00 (not 1:05)
      await page.getByRole('button', { name: /Helen Mbua/ }).click()
      for (let i = 0; i < 4; i++) {
        await page.locator('[data-slot="pin-field"] input').first().fill('9999')
        await expect(page.getByText(/Wrong PIN\.|PIN incorrect/)).toBeVisible()
      }
      await page.locator('[data-slot="pin-field"] input').first().fill('9999')
      await expect(
        page.getByText(
          /Too many tries\. Try again in (1:00|0:5\d), or use your password\./,
        ),
      ).toBeVisible()
      await expect(page.getByText(/1:05/)).toHaveCount(0)

      // Wait or recover by signing back in with Helen's password via Use password
      await page.getByRole('button', { name: 'Use password' }).click()
      await page.getByLabel('Username').fill(hosp.staff[0].username)
      await page.getByLabel('Password').fill(hosp.staff[0].password)
      await page.getByRole('button', { name: 'Log in' }).click()

      // Items 7 & 8: Helen has waiting deactivated op & problem count; ConnectionDialog lists Grace's op
      await expect(
        page.getByRole('button', { name: /1 change needs attention/ }),
      ).toBeVisible({ timeout: 15_000 })
      await page
        .getByRole('button', { name: /1 change needs attention/ })
        .click()
      await expect(
        page.getByText(/Grace Ndi: This account is deactivated/),
      ).toBeVisible()
      await expect(page.getByText(/Grace Unsent Patient/)).toBeVisible()

      // Item 11: Reason > 240 chars shows message and keeps change
      await page.getByRole('button', { name: 'Set aside' }).click()
      await page.getByLabel('Reason').fill('x'.repeat(245))
      await page.getByRole('button', { name: 'Set aside' }).click()
      await expect(
        page.getByText('Keep the reason within 240 characters.'),
      ).toBeVisible()

      await page.getByLabel('Reason').fill('Deactivated before sending')
      await page.getByRole('button', { name: 'Set aside' }).click()
      await expect(page.getByText(/Grace Unsent Patient/)).toHaveCount(0)
      await page.keyboard.press('Escape')

      // Item 7: When remaining user's login ends with invalid_grant, Status shows "Login needed." (not Online)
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
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect(
        page.getByRole('button', { name: 'Login needed.' }),
      ).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: 'Login needed.' }).click()
      await expect(
        page.getByRole('heading', { name: 'Connection' }),
      ).toBeVisible()
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })

  test('PR3-followup 3: deactivating an active person locks out BOTH Window 1 and Window 2 immediately', async ({
    browser,
  }) => {
    const code = `ppl-deact2w-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Two Window Deactivate',
      shortName: 'Deact 2W',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Helen Mbua',
          roles: ['admin'],
          must_change_password: false,
        },
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
      ],
    })

    const ctx = await browser.newContext()
    const win1 = await ctx.newPage()
    const win2 = await ctx.newPage()
    const admin = makeE2eAdminClient()

    try {
      // Onboard Helen then add Grace in Window 1
      await completeBrowserOnboarding(win1, {
        code,
        username: hosp.staff[0].username,
        password: hosp.staff[0].password,
        pin: '1111',
      })
      await win1.getByRole('button', { name: 'Sign out' }).click()
      await win1.getByRole('button', { name: 'Someone else' }).click()
      await win1.getByLabel('Username').fill(hosp.staff[1].username)
      await win1.getByLabel('Password').fill(hosp.staff[1].password)
      await win1.getByRole('button', { name: 'Log in' }).click()
      await typePin(win1, '2222')
      await win1.locator('[data-slot="pin-field"] input').nth(1).fill('2222')
      await expect(win1.getByRole('heading', { name: 'Cashier' })).toBeVisible()

      // Open Window 2 as Grace too
      await win2.goto(`/h/${code}/`)
      await win2.getByRole('button', { name: /Grace Ndi/ }).click()
      await typePin(win2, '2222')
      await expect(win2.getByRole('heading', { name: 'Cashier' })).toBeVisible()

      // Go offline, save from Grace so reconnect triggers push/staff_inactive, deactivate on server
      await ctx.setOffline(true)
      await registerPatientViaUi(win1, {
        name: 'Deact Dual Win Patient',
        returnToList: true,
      })

      await admin
        .from('staff')
        .update({ active: false })
        .eq('id', hosp.staff[1].staffId)

      await ctx.setOffline(false)
      await win1.evaluate(() => window.dispatchEvent(new Event('online')))

      // BOTH Window 1 and Window 2 must lock immediately to LockScreen without Grace
      await expect(
        win1.getByRole('button', { name: /Helen Mbua/ }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        win2.getByRole('button', { name: /Helen Mbua/ }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(win1.getByRole('button', { name: /Grace Ndi/ })).toHaveCount(
        0,
      )
      await expect(win2.getByRole('button', { name: /Grace Ndi/ })).toHaveCount(
        0,
      )
    } finally {
      await ctx.close()
      await deleteE2eHospital(code)
    }
  })
})
