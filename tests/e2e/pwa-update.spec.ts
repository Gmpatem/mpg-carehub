import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  getE2eSupabaseConfig,
} from './helpers/supabaseE2e.js'

const distDir = path.resolve('dist')

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

test('pressing Update now in one window reloads only that window, and 10s broken-boot rescue preserves local data', async ({
  context,
}) => {
  const code = `pwa-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Update Test Clinic',
    shortName: 'Update Test',
    staffSpecs: [
      {
        username: 'cashier1',
        full_name: 'Grace Ndi',
        roles: ['cashier'],
        must_change_password: false,
      },
    ],
  })

  let swVersion = 'v1'
  const cfg = getE2eSupabaseConfig()

  const server = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0]
    if (urlPath === '/sw.js') {
      const content = readFileSync(path.join(distDir, 'sw.js'), 'utf8')
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      })
      res.end(`${content}\n// build-${swVersion}\n`)
      return
    }

    const candidate = path.join(
      distDir,
      urlPath === '/' ? 'index.html' : urlPath,
    )
    if (existsSync(candidate) && !candidate.endsWith(path.sep)) {
      const ext = path.extname(candidate)
      try {
        const body = readFileSync(candidate)
        res.writeHead(200, {
          'Content-Type': mimeTypes[ext] ?? 'application/octet-stream',
        })
        res.end(body)
        return
      } catch {
        // Fall through
      }
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(readFileSync(path.join(distDir, 'index.html')))
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 4199
  const baseUrl = `http://127.0.0.1:${port}`
  expect(cfg.supabaseUrl.length).toBeGreaterThan(0)

  try {
    const pageA = await context.newPage()
    const pageB = await context.newPage()

    // Onboard in Window A against our test origin
    await pageA.goto(`${baseUrl}/h/${code}/`)
    await pageA.getByLabel('Username').fill(hosp.staff[0].username)
    await pageA.getByLabel('Password').fill(hosp.staff[0].password)
    await pageA.getByRole('button', { name: 'Log in' }).click()
    await pageA.locator('[data-slot="pin-field"] input').first().fill('1357')
    await pageA.locator('[data-slot="pin-field"] input').nth(1).fill('1357')
    await pageA
      .getByRole('button', { name: 'Continue without installing' })
      .click()
    await expect(pageA.getByRole('heading', { name: 'Cashier' })).toBeVisible({
      timeout: 20_000,
    })

    // Unlock in Window B with same PIN
    await pageB.goto(`${baseUrl}/h/${code}/`)
    await pageB.getByRole('button', { name: /Grace Ndi/ }).click()
    await pageB.locator('[data-slot="pin-field"] input').first().fill('1357')
    await expect(pageB.getByRole('heading', { name: 'Cashier' })).toBeVisible()

    // Wait for SW v1 active & reload both so both are controlled by SW v1
    await pageA.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready
      if (reg.active && reg.active.state !== 'activated') {
        await new Promise<void>((resolve) => {
          reg.active!.addEventListener('statechange', () => {
            if (reg.active?.state === 'activated') resolve()
          })
        })
      }
    })
    await Promise.all([pageA.reload(), pageB.reload()])
    await pageA.getByRole('button', { name: /Grace Ndi/ }).click()
    await pageA.locator('[data-slot="pin-field"] input').first().fill('1357')
    await pageB.getByRole('button', { name: /Grace Ndi/ }).click()
    await pageB.locator('[data-slot="pin-field"] input').first().fill('1357')
    await expect(pageA.getByRole('heading', { name: 'Cashier' })).toBeVisible()
    await expect(pageB.getByRole('heading', { name: 'Cashier' })).toBeVisible()

    await pageB.evaluate(() => {
      ;(window as unknown as { __windowBAlive: boolean }).__windowBAlive = true
    })

    swVersion = 'v2'
    await Promise.all([
      pageA.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/')
        await reg?.update()
      }),
      pageB.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/')
        await reg?.update()
      }),
    ])

    await expect(
      pageA.getByRole('button', { name: 'Update now' }),
    ).toBeVisible()
    await expect(
      pageB.getByRole('button', { name: 'Update now' }),
    ).toBeVisible()

    // Press Update now in Window A -> A reloads, B stays open with notice intact
    await pageA.getByRole('button', { name: 'Update now' }).click()
    await expect(pageA.getByRole('button', { name: 'Update now' })).toHaveCount(
      0,
    )

    const stillAlive = await pageB.evaluate(
      () => (window as unknown as { __windowBAlive?: boolean }).__windowBAlive,
    )
    expect(stillAlive).toBe(true)
    await expect(
      pageB.getByRole('button', { name: 'Update now' }),
    ).toBeVisible()

    await pageB.getByRole('button', { name: 'Update now' }).click()
    await expect(pageB.getByRole('button', { name: 'Update now' })).toHaveCount(
      0,
    )
    const reloadedAlive = await pageB.evaluate(
      () => (window as unknown as { __windowBAlive?: boolean }).__windowBAlive,
    )
    expect(reloadedAlive).toBeUndefined()
  } finally {
    server.close()
    await deleteE2eHospital(code)
  }
})

test('broken app entry script offers 10s Update now rescue without clearing local IndexedDB data', async ({
  browser,
}) => {
  const code = `rescue-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Rescue Clinic',
    shortName: 'Rescue Clinic',
    staffSpecs: [
      {
        username: 'cashier1',
        full_name: 'Grace Ndi',
        roles: ['cashier'],
        must_change_password: false,
      },
    ],
  })

  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()

  try {
    await completeBrowserOnboarding(page, {
      code,
      username: hosp.staff[0].username,
      password: hosp.staff[0].password,
      pin: '1357',
    })

    // Save a local offline test patient into Dexie first
    await page.getByRole('link', { name: 'Try saving' }).click()
    await page.getByLabel('Test patient name').fill('Local Preserved Patient')
    await page.getByRole('button', { name: 'Save a test patient' }).click()
    await expect(page.getByText('Local Preserved Patient')).toBeVisible()

    // Now break main JS bundle and wait > 10s for rescue script
    await page.route('**/assets/*.js', (route) => route.abort('failed'))
    await page.goto(`/h/${code}/`)

    await expect(page.getByText('The app did not finish starting')).toBeVisible(
      { timeout: 14_000 },
    )
    const rescueBtn = page.getByRole('button', { name: 'Update now' })
    await expect(rescueBtn).toBeVisible()

    // Restore JS route and click Update now -> app recovers and IndexedDB patient is untouched
    await page.unroute('**/assets/*.js')
    await rescueBtn.click()
    await page.getByRole('button', { name: /Grace Ndi/ }).click()
    await page.locator('[data-slot="pin-field"] input').first().fill('1357')
    await page.getByRole('link', { name: 'Try saving' }).click()
    await expect(page.getByText('Local Preserved Patient')).toBeVisible()
  } finally {
    await context.close()
    await deleteE2eHospital(code)
  }
})
