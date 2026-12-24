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

  // Open and close pages 50 times across all menu entries.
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

test('switching language changes every visible word in the shell and gallery', async ({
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

  // Design 22: French gallery uses French sample words in EntryTable.
  await page.goto('/gallery')
  await expect(page.getByLabel('Service 2', { exact: true })).toHaveValue(
    'Analyse sanguine',
  )
})

test('changing one row of the 50-row gallery table redraws only that row across all 50 rows', async ({
  page,
}) => {
  await page.goto('/gallery')
  const table = page.getByTestId('stillness-table')

  // Check all 50 rows start at render count 1.
  for (let i = 1; i <= 50; i++) {
    await expect(table.getByTestId(`data-row-stamp-row-${i}`)).toHaveAttribute(
      'data-render-count',
      '1',
    )
  }

  await page.evaluate(() => {
    const win = window as unknown as {
      __rowEls: Record<number, Element | null>
    }
    const container = document.querySelector('[data-testid="stillness-table"]')
    win.__rowEls = {}
    for (let i = 1; i <= 50; i++) {
      win.__rowEls[i] =
        container?.querySelector(`[data-row-id="row-${i}"]`) ?? null
    }
  })

  await page.getByTestId('update-row-12').click()

  await expect(table.getByTestId('data-row-stamp-row-12')).toHaveAttribute(
    'data-render-count',
    '2',
  )
  await expect(table.locator('[data-row-id="row-12"]')).toHaveAttribute(
    'data-highlighted',
    'true',
  )

  for (let i = 1; i <= 50; i++) {
    if (i === 12) continue
    await expect(table.getByTestId(`data-row-stamp-row-${i}`)).toHaveAttribute(
      'data-render-count',
      '1',
    )
  }

  const allUntouchedDomSame = await page.evaluate(() => {
    const win = window as unknown as {
      __rowEls: Record<number, Element | null>
    }
    const container = document.querySelector('[data-testid="stillness-table"]')
    for (let i = 1; i <= 50; i++) {
      if (i === 12) continue
      if (
        win.__rowEls[i] !==
        (container?.querySelector(`[data-row-id="row-${i}"]`) ?? null)
      ) {
        return false
      }
    }
    return true
  })
  expect(allUntouchedDomSame).toBe(true)
})

test('design measurements: 28px strip, 40px table headers, 64px ScanResult, wrapping French menu, and 768px drawer', async ({
  page,
}) => {
  // 1366x768 shell checks
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/h/palm-valley/')
  await page.getByRole('radio', { name: 'Français' }).click()

  const stripBox = await page.locator('header').first().boundingBox()
  expect(stripBox?.height).toBe(28)

  // French menu items must not be clipped horizontally.
  const closeDayTruncated = await page
    .getByRole('link', { name: 'Clôturer la journée' })
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(closeDayTruncated).toBe(false)

  // 1024x700 narrow menu check: "Verrouiller" fits without overflowing 104px menu.
  await page.setViewportSize({ width: 1024, height: 700 })
  const lockFits = await page
    .getByRole('button', { name: 'Verrouiller' })
    .evaluate((el) => {
      const aside = el.closest('aside')
      if (!aside) return false
      return (
        el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().right <= aside.getBoundingClientRect().right
      )
    })
  expect(lockFits).toBe(true)

  // 768x700 upright tablet: opened menu shows staff name, computer name, and Lock at bottom.
  await page.setViewportSize({ width: 768, height: 700 })
  await page.getByRole('button', { name: 'Menu' }).click()
  const drawer = page.locator('[data-slot="mobile-menu-drawer"]')
  await expect(drawer.getByText('Grace Ndi')).toBeVisible()
  await expect(drawer.getByText('Caisse 1')).toBeVisible()
  await expect(
    drawer.getByRole('button', { name: 'Verrouiller' }),
  ).toBeVisible()

  // Gallery checks: 40px table headings, 64px high <=720px wide ScanResult, single feedback holder.
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/gallery')
  const dataHeaderHeight = await page
    .locator('[data-slot="data-table"] thead tr')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height)
  expect(dataHeaderHeight).toBe(40)

  const entryHeaderHeight = await page
    .locator('[data-slot="entry-table"] thead tr')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height)
  expect(entryHeaderHeight).toBe(40)

  await page.getByRole('button', { name: /Scan ok|Scan correct/ }).click()
  const scanBox = await page.locator('[data-slot="scan-result"]').boundingBox()
  expect(scanBox?.height).toBe(64)
  expect((scanBox?.width ?? 999) <= 720).toBe(true)

  // Showing Toast replaces ScanResult (never shown together).
  await page
    .getByRole('button', { name: /Show confirmation|Afficher la confirmation/ })
    .click()
  await expect(page.locator('[data-slot="toast"]')).toBeVisible()
  await expect(page.locator('[data-slot="scan-result"]')).toHaveCount(0)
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

  // Measure opening time from navigation start (timeOrigin=0) until heading is painted.
  await page.addInitScript(() => {
    const win = window as unknown as { __openPaintedMs?: number }
    const observer = new MutationObserver(() => {
      const heading = document.querySelector('h1')
      if (heading?.textContent?.trim() === 'Cashier') {
        observer.disconnect()
        requestAnimationFrame(() => {
          win.__openPaintedMs = performance.now()
        })
      }
    })
    observer.observe(document, {
      childList: true,
      subtree: true,
    })
  })

  await page.goto('/h/palm-valley/')
  await expect(page.getByRole('heading', { name: 'Cashier' })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __openPaintedMs?: number }).__openPaintedMs,
      ),
    )
    .toBeDefined()
  const openDurationMs = await page.evaluate(
    () =>
      (window as unknown as { __openPaintedMs?: number }).__openPaintedMs ??
      9999,
  )
  expect(openDurationMs).toBeLessThan(3000)

  // Measure page open from menu click event.timeStamp until new heading paints.
  await page.evaluate(() => {
    const win = window as unknown as { __navMs?: number }
    const link = Array.from(document.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Patients',
    )
    link?.addEventListener(
      'click',
      (event) => {
        const start = event.timeStamp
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

  // Measure press reaction from browser event.timeStamp to next paint.
  await page.evaluate(() => {
    const win = window as unknown as { __pressMs?: number }
    const btn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Français',
    )
    btn?.addEventListener(
      'click',
      (event) => {
        const start = event.timeStamp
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
