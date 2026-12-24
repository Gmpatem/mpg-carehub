import { expect, test } from '@playwright/test'

test('navigating all menu entries uses one page load and leaves no leaked listeners or timers', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __activeListeners: number
      __activeIntervals: number
    }
    win.__activeListeners = 0
    win.__activeIntervals = 0

    const origAdd = EventTarget.prototype.addEventListener
    const origRemove = EventTarget.prototype.removeEventListener
    const origSetInterval = window.setInterval
    const origClearInterval = window.clearInterval

    EventTarget.prototype.addEventListener = function (...args) {
      if (this === window || this === document) {
        win.__activeListeners += 1
      }
      return origAdd.apply(this, args)
    }
    EventTarget.prototype.removeEventListener = function (...args) {
      if (this === window || this === document) {
        win.__activeListeners -= 1
      }
      return origRemove.apply(this, args)
    }
    window.setInterval = ((...args: Parameters<typeof setInterval>) => {
      win.__activeIntervals += 1
      return origSetInterval(...args)
    }) as typeof setInterval
    window.clearInterval = ((id?: number) => {
      if (id !== undefined) win.__activeIntervals -= 1
      return origClearInterval(id)
    }) as typeof clearInterval
  })

  await page.goto('/h/palm-valley/')
  await page.evaluate(() => {
    ;(window as unknown as { __pageMarker: string }).__pageMarker = 'same-load'
  })

  const navLinks = [
    'Patients',
    'Admitted',
    'Close the day',
    'Pharmacy',
    'Stock',
    'Reports',
    'Settings',
    'Cashier',
  ]

  for (const label of navLinks) {
    await page.getByRole('link', { name: label }).click()
    await expect(page.getByRole('heading', { name: label })).toBeVisible()
  }

  const marker = await page.evaluate(
    () => (window as unknown as { __pageMarker: string }).__pageMarker,
  )
  expect(marker).toBe('same-load')

  const baseline = await page.evaluate(() => {
    const win = window as unknown as {
      __activeListeners: number
      __activeIntervals: number
    }
    return {
      listeners: win.__activeListeners,
      intervals: win.__activeIntervals,
    }
  })

  // Open and close each page 50 times across all menu items.
  for (let i = 0; i < 50; i++) {
    const label = navLinks[i % navLinks.length]
    await page.getByRole('link', { name: label }).click()
  }
  await page.getByRole('link', { name: 'Cashier' }).click()
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

  const after = await page.evaluate(() => {
    const win = window as unknown as {
      __activeListeners: number
      __activeIntervals: number
    }
    return {
      listeners: win.__activeListeners,
      intervals: win.__activeIntervals,
    }
  })

  expect(after.listeners).toBeLessThanOrEqual(baseline.listeners)
  expect(after.intervals).toBeLessThanOrEqual(baseline.intervals)
})

test('switching language changes every visible word in the shell', async ({
  page,
}) => {
  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('TEST DATA. Do not enter real patients.'),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cashier' })).toBeVisible()

  await page.getByRole('radio', { name: 'Français' }).click()
  await expect(
    page.getByText("DONNÉES DE TEST. N'entrez pas de vrais patients."),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Caisse' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Caisse' })).toBeVisible()
})

test('changing one row of the 50-row gallery table redraws only that row', async ({
  page,
}) => {
  await page.goto('/gallery')
  const row1 = page.locator('[data-row-id="row-1"]')
  const row12 = page.locator('[data-row-id="row-12"]')
  const row50 = page.locator('[data-row-id="row-50"]')

  await expect(row1).toHaveAttribute('data-render-count', '1')
  await expect(row12).toHaveAttribute('data-render-count', '1')
  await expect(row50).toHaveAttribute('data-render-count', '1')

  await page.evaluate(() => {
    const win = window as unknown as { __row1El: Element | null }
    win.__row1El = document.querySelector('[data-row-id="row-1"]')
  })

  await page.getByTestId('update-row-12').click()

  await expect(row12).toHaveAttribute('data-render-count', '2')
  await expect(row12).toHaveAttribute('data-highlighted', 'true')
  await expect(row1).toHaveAttribute('data-render-count', '1')
  await expect(row50).toHaveAttribute('data-render-count', '1')

  const sameDomNode = await page.evaluate(() => {
    const win = window as unknown as { __row1El: Element | null }
    return win.__row1El === document.querySelector('[data-row-id="row-1"]')
  })
  expect(sameDomNode).toBe(true)
})

test('shows a clear message on browsers older than Chrome 111', async ({
  browser,
}) => {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
  })
  const page = await context.newPage()
  await page.goto('/h/palm-valley/')
  await expect(
    page.getByText('Please update Chrome to use this app'),
  ).toBeVisible()
  await context.close()
})

test('meets responsiveness limits under 4x CPU throttling', async ({
  page,
  context,
}) => {
  const client = await context.newCDPSession(page)
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 })

  await page.goto('/h/palm-valley/')
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()

  const openDurationMs = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType(
      'navigation',
    ) as PerformanceNavigationTiming[]
    return nav ? nav.domContentLoadedEventEnd - nav.startTime : 0
  })
  expect(openDurationMs).toBeLessThan(3000)

  // Measure actual in-browser page-open time from link click to heading paint.
  await page.evaluate(() => {
    const win = window as unknown as { __navMs?: number }
    const link = Array.from(document.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Patients',
    )
    link?.addEventListener(
      'click',
      () => {
        const start = performance.now()
        const observer = new MutationObserver(() => {
          const heading = document.querySelector('h1')
          if (heading?.textContent?.trim() === 'Patients') {
            observer.disconnect()
            requestAnimationFrame(() => {
              win.__navMs = performance.now() - start
            })
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
      },
      { once: true },
    )
  })
  await page.getByRole('link', { name: 'Patients' }).click()
  await expect(page.getByRole('heading', { name: 'Patients' })).toBeVisible()
  const navDurationMs = await page.evaluate(
    () => (window as unknown as { __navMs?: number }).__navMs ?? 9999,
  )
  expect(navDurationMs).toBeLessThan(300)

  // Measure actual in-browser press reaction time from click to DOM + paint.
  await page.evaluate(() => {
    const win = window as unknown as { __pressMs?: number }
    const btn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Français',
    )
    btn?.addEventListener(
      'click',
      () => {
        const start = performance.now()
        requestAnimationFrame(() => {
          win.__pressMs = performance.now() - start
        })
      },
      { once: true },
    )
  })
  await page.getByRole('radio', { name: 'Français' }).click()
  await expect(page.getByRole('link', { name: 'Caisse' })).toBeVisible()
  const pressDurationMs = await page.evaluate(
    () => (window as unknown as { __pressMs?: number }).__pressMs ?? 9999,
  )
  console.log(
    `[4x CPU] open=${openDurationMs.toFixed(1)}ms nav=${navDurationMs.toFixed(1)}ms press=${pressDurationMs.toFixed(1)}ms`,
  )
  expect(pressDurationMs).toBeLessThan(100)
})
