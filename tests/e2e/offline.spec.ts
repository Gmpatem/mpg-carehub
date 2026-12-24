import { expect, test } from '@playwright/test'

test('serves the built app offline via the service worker', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await expect(page.getByText('MPG Care Hub setup is working')).toBeVisible()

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

  await context.setOffline(true)
  await page.reload()

  await expect(page.getByText('MPG Care Hub setup is working')).toBeVisible()
})
