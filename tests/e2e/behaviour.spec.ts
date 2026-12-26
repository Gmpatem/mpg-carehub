import { expect, test } from '@playwright/test'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
} from './helpers/supabaseE2e.js'

test('navigating all menu entries uses one page load and leaves no leaked listeners or timers', async ({
  page,
}) => {
  const code = `beh-nav-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Behaviour Clinic',
    shortName: 'Behaviour Clinic',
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

    await completeBrowserOnboarding(page, {
      code,
      username: hosp.staff[0].username,
      password: hosp.staff[0].password,
      pin: '1357',
      computerName: 'Cashier 1',
    })

    await page.evaluate(() => {
      ;(window as unknown as { __pageMarker: string }).__pageMarker =
        'same-load'
    })

    const navLinks = [
      'Patients',
      'Admitted',
      'Close shift',
      'Pharmacy',
      'Stock',
      'Home',
      'Hospital',
      'Cashier',
    ]

    for (const label of navLinks) {
      await page
        .getByRole('navigation', { name: 'Main menu' })
        .getByRole('link', { name: label, exact: true })
        .first()
        .click()
      const expectedHeading =
        label === 'Pharmacy'
          ? 'Waiting for drugs'
          : label === 'Hospital'
            ? 'Settings'
            : label
      await expect(
        page.getByRole('heading', { name: expectedHeading, level: 1 }),
      ).toBeVisible()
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

    for (let i = 0; i < 50; i++) {
      const label = navLinks[i % navLinks.length]
      await page
        .getByRole('navigation', { name: 'Main menu' })
        .getByRole('link', { name: label, exact: true })
        .first()
        .click()
    }
    await page
      .getByRole('navigation', { name: 'Main menu' })
      .getByRole('link', { name: 'Cashier', exact: true })
      .first()
      .click()
    await expect(
      page.getByRole('heading', { name: 'Cashier', level: 1 }),
    ).toBeVisible()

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
  } finally {
    await deleteE2eHospital(code)
  }
})

test('switching language changes every visible word and matches French shell design measurements', async ({
  page,
}) => {
  const code = `beh-fr-${Date.now().toString(36)}`
  const hosp = await createE2eHospital({
    code,
    name: 'Palm Valley Hospital',
    shortName: 'Palm Valley',
    colour: 'blue',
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
      computerName: 'Caisse 1',
    })

    await page.setViewportSize({ width: 1366, height: 768 })
    await expect(page.getByText('TEST DATA', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Cashier' })).toBeVisible()

    // Switch language via the person menu dialog (moved from sidebar footer in 1.16)
    await page.getByRole('button', { name: /Grace Ndi/i }).click()
    await page.getByRole('radio', { name: 'Français' }).click()
    await page.keyboard.press('Escape')
    await expect(
      page.getByText('DONNÉES DE TEST', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'Caisse', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Caisse', level: 1 }),
    ).toBeVisible()

    const headerBox = await page.locator('header').first().boundingBox()
    expect(headerBox?.height).toBe(64)

    const closeDayTruncated = await page
      .getByRole('link', { name: 'Clôturer la caisse' })
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1)
    expect(closeDayTruncated).toBe(false)

    await page.setViewportSize({ width: 1024, height: 700 })
    const lockFits = await page
      .getByRole('button', { name: 'Se déconnecter' })
      .evaluate((el) => {
        const aside = el.closest('aside')
        if (!aside) return false
        return (
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <=
            aside.getBoundingClientRect().right
        )
      })
    expect(lockFits).toBe(true)

    await page.setViewportSize({ width: 768, height: 700 })
    await page.getByRole('button', { name: 'Menu' }).click()
    const drawer = page.locator('[data-slot="mobile-menu-drawer"]')
    await expect(drawer.getByText('Grace Ndi')).toBeVisible()
    await expect(drawer.getByText(/Caisse 1/)).toBeVisible()
    await expect(
      drawer.getByRole('button', { name: 'Se déconnecter' }),
    ).toBeVisible()

    // Short window drawer scrollability & 4px gap (gap-1 in SideMenu 1.16)
    for (const vp of [
      { width: 768, height: 650 },
      { width: 390, height: 700 },
    ]) {
      await page.setViewportSize(vp)
      const navGap = await drawer
        .locator('nav')
        .evaluate((el) => getComputedStyle(el).rowGap)
      expect(navGap).toBe('4px')
      const signOutBox = await drawer
        .getByRole('button', { name: 'Se déconnecter' })
        .boundingBox()
      expect(signOutBox).not.toBeNull()
      expect(
        (signOutBox?.y ?? 0) + (signOutBox?.height ?? 0),
      ).toBeLessThanOrEqual(vp.height)
    }

    // French gallery checks
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/gallery')
    await expect(page.getByLabel('Service 2', { exact: true })).toHaveValue(
      'Analyse sanguine',
    )
  } finally {
    await deleteE2eHospital(code)
  }
})

test('gallery 50-row stillness, headers, ScanResult, floating FeedbackViewport, PinField 8px gap, and button width', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/gallery')

  const table = page.getByTestId('stillness-table')
  for (let i = 1; i <= 50; i++) {
    await expect(table.getByTestId(`data-row-stamp-row-${i}`)).toHaveAttribute(
      'data-render-count',
      '1',
    )
  }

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

  const dataHeaderHeight = await page
    .locator('[data-slot="data-table"] thead tr')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height)
  expect(dataHeaderHeight).toBe(34)

  const entryHeaderHeight = await page
    .locator('[data-slot="entry-table"] thead tr')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height)
  expect(entryHeaderHeight).toBe(34)

  const pinGap = await page
    .locator('[data-slot="pin-field"] > div')
    .first()
    .evaluate((el) => getComputedStyle(el).columnGap)
  expect(pinGap).toBe('8px')

  const scanBtn = page.getByRole('button', { name: 'Scan ok' })
  await scanBtn.scrollIntoViewIfNeeded()
  const beforeScroll = await page.evaluate(() => ({
    scrollY: window.scrollY,
    scrollHeight: document.documentElement.scrollHeight,
  }))
  await scanBtn.click()
  const scanBox = await page.locator('[data-slot="scan-result"]').boundingBox()
  expect(scanBox?.height).toBe(64)
  expect((scanBox?.width ?? 999) <= 720).toBe(true)
  expect((scanBox?.y ?? 0) + (scanBox?.height ?? 0)).toBeLessThanOrEqual(768)

  const afterScroll = await page.evaluate(() => ({
    scrollY: window.scrollY,
    scrollHeight: document.documentElement.scrollHeight,
  }))
  expect(afterScroll.scrollY).toBe(beforeScroll.scrollY)
  expect(afterScroll.scrollHeight).toBe(beforeScroll.scrollHeight)

  await page.getByRole('button', { name: 'Show confirmation' }).click()
  await expect(page.locator('[data-slot="toast"]')).toBeVisible()
  await expect(page.locator('[data-slot="scan-result"]')).toHaveCount(0)

  // Working button width + 300ms delayed spinner
  const noSwContext = await browser.newContext({ serviceWorkers: 'block' })
  const codePage = await noSwContext.newPage()
  await codePage.route('**/delay-hospital/brand.json', async (route) => {
    await new Promise((r) => setTimeout(r, 800))
    await route.fulfill({ status: 404, body: '' })
  })
  await codePage.goto('/')
  const continueBtn = codePage.locator('form button[type="submit"]')
  const widthBefore = (await continueBtn.boundingBox())!.width
  await codePage.getByLabel('Hospital code').fill('delay-hospital')
  await continueBtn.click()
  await expect(continueBtn).toBeDisabled()
  const widthDuring = (await continueBtn.boundingBox())!.width
  expect(Math.abs(widthDuring - widthBefore)).toBeLessThanOrEqual(1)
  await expect(continueBtn).not.toHaveAttribute('data-working', 'true')
  await expect(continueBtn).toHaveAttribute('data-working', 'true')
  const widthWorking = (await continueBtn.boundingBox())!.width
  expect(Math.abs(widthWorking - widthBefore)).toBeLessThanOrEqual(1)
  await noSwContext.close()
})

test('shows a clear message on browsers older than Chrome 111', async ({
  browser,
}) => {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
  })
  const page = await context.newPage()
  await page.goto('/')
  await expect(
    page.getByText('Please update Chrome to use this app'),
  ).toBeVisible()
  await context.close()
})
