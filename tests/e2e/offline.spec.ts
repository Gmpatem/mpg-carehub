import { expect, test } from '@playwright/test'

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

test('serves palm-valley and hill-clinic offline with separate manifests, colours, and logos', async ({
  page,
  context,
}) => {
  const cdp = await context.newCDPSession(page)

  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/brand/palm-valley/manifest.webmanifest',
  )
  await waitForServiceWorkerActivated(page)

  // Bug 4: Wait until brand files (including logo) are cached before going offline.
  await expect
    .poll(async () => {
      return await page.evaluate(async () => {
        const cache = await caches.open('hospital-brand-files')
        const keys = await cache.keys()
        return keys.some((req) => req.url.includes('/palm-valley/logo.png'))
      })
    })
    .toBe(true)

  const pvInstall = await cdp.send('Page.getInstallabilityErrors')
  expect(pvInstall.installabilityErrors).toEqual([])

  await page.goto('/h/hill-clinic/')
  await expect(
    page.getByText('Hill Clinic', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'green')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/brand/hill-clinic/manifest.webmanifest',
  )

  const hcInstall = await cdp.send('Page.getInstallabilityErrors')
  expect(hcInstall.installabilityErrors).toEqual([])

  await context.setOffline(true)
  await page.reload()
  await expect(
    page.getByText('Hill Clinic', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'green')

  // Bug 4: Reopen palm-valley offline and verify its logo really loaded.
  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
  await expect
    .poll(async () => {
      return await page
        .locator('aside img')
        .first()
        .evaluate((img: HTMLImageElement) => ({
          complete: img.complete,
          naturalWidth: img.naturalWidth,
        }))
    })
    .toEqual({ complete: true, naturalWidth: 240 })
})

test('plain / is not installable and entering a code adds the manifest link', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByLabel('Hospital code')).toBeVisible()
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)

  // Bug 2: typing code on / and pressing Continue must add manifest link.
  await page.getByLabel('Hospital code').fill('palm-valley')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/h\/palm-valley\/cashier$/)
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/brand/palm-valley/manifest.webmanifest',
  )

  // Bug 2: correcting an unknown address must also add the manifest link.
  await page.goto('/h/does-not-exist/')
  await expect(
    page.getByText('This address is not correct. Enter your hospital code.'),
  ).toBeVisible()
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)

  await page.getByLabel('Hospital code').fill('hill-clinic')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/h\/hill-clinic\/cashier$/)
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/brand/hill-clinic/manifest.webmanifest',
  )
})

test('unknown pages redirect cleanly without endless /cashier loops', async ({
  page,
}) => {
  // Bug 1: /h/palm-valley/nothing must redirect cleanly to /h/palm-valley/cashier
  await page.goto('/h/palm-valley/nothing')
  await expect(page).toHaveURL(/\/h\/palm-valley\/cashier$/)
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
})

test('keeps known hospitals on 500 or HTML portal responses and distinguishes never-opened errors', async ({
  browser,
}) => {
  // Bug 3: block service workers so requests really hit the server/route.
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()

  // First visit caches palm-valley locally.
  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')

  // Simulate 500 server error for known hospital -> must keep hospital, colour, name, logo.
  await page.route('**/brand/palm-valley/brand.json', (route) =>
    route.fulfill({ status: 500, body: 'Server error' }),
  )
  await page.reload()
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
  await expect(
    page.getByText('This address is not correct. Enter your hospital code.'),
  ).toHaveCount(0)

  // Simulate Wi-Fi login HTML captive portal for known hospital -> must keep hospital.
  await page.unroute('**/brand/palm-valley/brand.json')
  await page.route('**/brand/palm-valley/brand.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<html><body>Wi-Fi Login Portal</body></html>',
    }),
  )
  await page.reload()
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')

  // Never-opened hospital with 500 -> show connection message, not wrong address.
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

  // Never-opened hospital with captive portal HTML -> show connection message, not wrong address.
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

  await context.close()
})

test('deep links open directly without error', async ({ page }) => {
  await page.goto('/h/palm-valley/pharmacy')
  await expect(page.getByRole('heading', { name: 'Pharmacy' })).toBeVisible()
})
