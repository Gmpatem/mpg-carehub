import { expect, test } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  createSolidPngDataUrl,
  deleteE2eHospital,
  getE2eSupabaseConfig,
} from './helpers/supabaseE2e.js'

async function waitForServiceWorkerActivated(
  page: import('@playwright/test').Page,
) {
  const swState = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const sw = registration.active
    if (!sw) return null
    if (sw.state === 'activated') return sw.state

    return await new Promise<ServiceWorkerState>((resolve) => {
      const onStateChange = () => {
        if (sw.state === 'activated') {
          sw.removeEventListener('statechange', onStateChange)
          resolve(sw.state)
        }
      }
      sw.addEventListener('statechange', onStateChange)
    })
  })
  expect(swState).toBe('activated')
}

test('serves two hospitals offline from Supabase brand storage with separate manifests, colours, and logos', async ({
  page,
  context,
}) => {
  const suffix = Date.now().toString(36)
  const pvCode = `pv-off-${suffix}`
  const hcCode = `hc-off-${suffix}`
  const cfg = getE2eSupabaseConfig()

  await createE2eHospital({
    code: pvCode,
    name: 'Palm Valley Hospital',
    shortName: 'Palm Valley',
    colour: 'blue',
    logoDataUrl: createSolidPngDataUrl(240, 120, [31, 95, 168]),
  })
  await createE2eHospital({
    code: hcCode,
    name: 'Hill Clinic',
    shortName: 'Hill Clinic',
    colour: 'green',
    logoDataUrl: null,
  })

  try {
    const cdp = await context.newCDPSession(page)

    await page.goto(`/h/${pvCode}/`)
    await expect(
      page.getByRole('heading', { name: 'Palm Valley Hospital' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      `${cfg.supabaseUrl}/storage/v1/object/public/brand/${pvCode}/manifest.webmanifest`,
    )
    await waitForServiceWorkerActivated(page)

    // Wait until brand files (including logo and icon192) are cached offline before disconnecting.
    await expect
      .poll(async () => {
        return await page.evaluate(async (code) => {
          const cache = await caches.open('hospital-brand-files')
          const keys = await cache.keys()
          return keys.some((req) => req.url.includes(`/${code}/logo-`))
        }, pvCode)
      })
      .toBe(true)

    const pvInstall = await cdp.send('Page.getInstallabilityErrors')
    expect(pvInstall.installabilityErrors).toEqual([])

    await page.goto(`/h/${hcCode}/`)
    await expect(page.getByText('Hill Clinic').first()).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'green')
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      `${cfg.supabaseUrl}/storage/v1/object/public/brand/${hcCode}/manifest.webmanifest`,
    )

    const hcInstall = await cdp.send('Page.getInstallabilityErrors')
    expect(hcInstall.installabilityErrors).toEqual([])

    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('Hill Clinic').first()).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'green')

    // Reopen first hospital offline and verify its logo really loaded from cache.
    await page.goto(`/h/${pvCode}/`)
    await expect(
      page.getByRole('heading', { name: 'Palm Valley Hospital' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
    await expect
      .poll(async () => {
        return await page
          .locator('img')
          .first()
          .evaluate((img: HTMLImageElement) => ({
            complete: img.complete,
            naturalWidth: img.naturalWidth,
          }))
      })
      .toEqual({ complete: true, naturalWidth: 240 })
  } finally {
    await context.setOffline(false)
    await deleteE2eHospital(pvCode)
    await deleteE2eHospital(hcCode)
  }
})

test('plain / is not installable and entering a code adds the manifest link', async ({
  page,
}) => {
  const suffix = Date.now().toString(36)
  const pvCode = `pv-code-${suffix}`
  const hcCode = `hc-code-${suffix}`
  const cfg = getE2eSupabaseConfig()

  await createE2eHospital({
    code: pvCode,
    name: 'Palm Valley Hospital',
    shortName: 'Palm Valley',
    colour: 'blue',
  })
  await createE2eHospital({
    code: hcCode,
    name: 'Hill Clinic',
    shortName: 'Hill Clinic',
    colour: 'green',
  })

  try {
    await page.goto('/')
    await expect(page.getByLabel('Hospital code')).toBeVisible()
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)

    await page.getByLabel('Hospital code').fill(pvCode)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/h/${pvCode}/?$`))
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      `${cfg.supabaseUrl}/storage/v1/object/public/brand/${pvCode}/manifest.webmanifest`,
    )

    // Unknown hospital code (Supabase returns HTTP 400 with "not_found")
    await page.goto('/h/does-not-exist/')
    await expect(
      page.getByText('This address is not correct. Enter your hospital code.'),
    ).toBeVisible()
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)

    await page.getByLabel('Hospital code').fill(hcCode)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/h/${hcCode}/?$`))
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      `${cfg.supabaseUrl}/storage/v1/object/public/brand/${hcCode}/manifest.webmanifest`,
    )
  } finally {
    await deleteE2eHospital(pvCode)
    await deleteE2eHospital(hcCode)
  }
})

test('unknown pages and deep links redirect/open cleanly after onboarding', async ({
  page,
}) => {
  const code = `nav-off-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Nav Clinic',
    shortName: 'Nav Clinic',
    staffSpecs: [
      {
        username: 'grace',
        full_name: 'Grace Ndi',
        roles: ['cashier', 'pharmacist', 'storekeeper', 'admin'],
        must_change_password: false,
      },
    ],
  })

  try {
    await completeBrowserOnboarding(page, {
      code,
      username: hosp.staff[0].username,
      password: hosp.staff[0].password,
      pin: '1357',
    })

    // Unknown sub-route redirects cleanly to Cashier without endless loops
    await page.goto(`/h/${code}/nothing`)
    await page.getByRole('button', { name: /Grace Ndi/ }).click()
    await page.locator('[data-slot="pin-field"] input').first().fill('1357')
    await expect(page).toHaveURL(new RegExp(`/h/${code}/cashier$`))
    await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

    // Deep link opens directly without error after PIN unlock
    await page.goto(`/h/${code}/pharmacy`)
    await page.getByRole('button', { name: /Grace Ndi/ }).click()
    await page.locator('[data-slot="pin-field"] input').first().fill('1357')
    await expect(
      page.getByRole('heading', { name: 'Waiting for drugs' }),
    ).toBeVisible()
  } finally {
    await deleteE2eHospital(code)
  }
})

test('keeps known hospitals on 500 or HTML portal responses and distinguishes never-opened errors', async ({
  browser,
}) => {
  const code = `err-off-${Date.now().toString(36)}`
  await createE2eHospital({
    code,
    name: 'Palm Valley Hospital',
    shortName: 'Palm Valley',
    colour: 'blue',
  })

  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()

  try {
    await page.goto(`/h/${code}/`)
    await expect(
      page.getByRole('heading', { name: 'Palm Valley Hospital' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')

    await page.route(`**/brand/${code}/brand.json`, (route) =>
      route.fulfill({ status: 500, body: 'Server error' }),
    )
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Palm Valley Hospital' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
    await expect(
      page.getByText('This address is not correct. Enter your hospital code.'),
    ).toHaveCount(0)

    await page.unroute(`**/brand/${code}/brand.json`)
    await page.route(`**/brand/${code}/brand.json`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body>Wi-Fi Login Portal</body></html>',
      }),
    )
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'Palm Valley Hospital' }),
    ).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')

    await page.route('**/brand/never-opened-500/brand.json', (route) =>
      route.fulfill({ status: 500, body: 'Server error' }),
    )
    await page.goto('/h/never-opened-500/')
    await expect(
      page.getByText(
        'Could not reach the server. Check your internet connection and try again.',
      ),
    ).toBeVisible()
    await expect(
      page.getByText('This address is not correct. Enter your hospital code.'),
    ).toHaveCount(0)

    await page.route('**/brand/never-opened-portal/brand.json', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body>Wi-Fi Login Portal</body></html>',
      }),
    )
    await page.goto('/h/never-opened-portal/')
    await expect(
      page.getByText(
        'Could not reach the server. Check your internet connection and try again.',
      ),
    ).toBeVisible()
    await expect(
      page.getByText('This address is not correct. Enter your hospital code.'),
    ).toHaveCount(0)
  } finally {
    await context.close()
    await deleteE2eHospital(code)
  }
})

test('Item 13: opens previously unopened lazy area pages and Connection dialog offline via service worker precache', async ({
  page,
  context,
}) => {
  const code = `lazy-off-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Lazy Offline Hospital',
    shortName: 'Lazy Off',
    colour: 'teal',
    staffSpecs: [
      {
        username: 'multiuser',
        full_name: 'Grace Multi',
        roles: ['cashier', 'pharmacist', 'storekeeper', 'admin'],
        must_change_password: false,
      },
    ],
  })

  try {
    await completeBrowserOnboarding(page, {
      code,
      username: hosp.staff[0].username,
      password: hosp.staff[0].password,
      pin: '1357',
    })
    await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
    await waitForServiceWorkerActivated(page)

    // PR3-followup 2a: First-day visit WITHOUT reload — clientsClaim must control this page immediately
    // and going offline right after first login must keep all unopened pages and Connection dialog working.
    await expect
      .poll(() =>
        page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
      )
      .toBe(true)

    await context.setOffline(true)

    for (const [linkName, headingName] of [
      ['Patients', 'Patients'],
      ['Admitted', 'Admitted'],
      ['Pharmacy', 'Waiting for drugs'],
      ['Stock', 'Stock'],
      ['To receive', 'To receive'],
      ['Hospital', 'Hospital'],
    ] as const) {
      const link = page.getByRole('link', { name: linkName, exact: true })
      if (!(await link.first().isVisible())) {
        await page.getByRole('button', { name: 'Administration' }).click()
      }
      await link.first().click()
      await expect(
        page.getByRole('heading', { name: headingName, level: 1 }),
      ).toBeVisible()
    }

    await page
      .getByRole('button', { name: /Offline|Online|Login needed|attention/i })
      .first()
      .click()
    await expect(page.getByRole('dialog')).toBeVisible()
  } finally {
    await context.setOffline(false)
    await deleteE2eHospital(code)
  }
})
