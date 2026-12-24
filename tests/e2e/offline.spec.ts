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

test('serves palm-valley and hill-clinic offline with separate manifests and colours', async ({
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

  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('Palm Valley', { exact: true }).first(),
  ).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-brand', 'blue')
})

test('plain / is not installable and unknown hospital codes show a clear message', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByLabel('Hospital code')).toBeVisible()
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)

  await page.goto('/h/does-not-exist/')
  await expect(
    page.getByText('This address is not correct. Enter your hospital code.'),
  ).toBeVisible()
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0)
})

test('deep links open directly without error', async ({ page }) => {
  await page.goto('/h/palm-valley/pharmacy')
  await expect(page.getByRole('heading', { name: 'Pharmacy' })).toBeVisible()
})
