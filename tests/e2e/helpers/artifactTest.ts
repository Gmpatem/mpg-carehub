import { test as base, type Page } from '@playwright/test'

export * from '@playwright/test'

function protectScreenshots(page: Page) {
  const screenshot = page.screenshot.bind(page)
  page.screenshot = (options = {}) =>
    screenshot({
      ...options,
      mask: [
        ...(options.mask ?? []),
        page.locator('input[type="password"], [data-slot="pin-field"]'),
        page.getByText(/^[a-z]+-\d{4}-[a-z]+$/),
      ],
    })
}

/** Mask credentials in manual/failure pictures and close every test-owned
 * context, including contexts explicitly created for other staff members. */
export const test = base.extend<{ protectArtifacts: void }>({
  protectArtifacts: [
    async ({ browser }, run) => {
      const newContext = browser.newContext.bind(browser)
      const owned = new Set<Awaited<ReturnType<typeof newContext>>>()
      browser.newContext = async (options) => {
        const context = await newContext(options)
        owned.add(context)
        context.on('page', protectScreenshots)
        return context
      }
      try {
        await run()
      } finally {
        // Closing contexts also stops outstanding sync before the next test.
        await Promise.all([...owned].map((context) => context.close()))
        browser.newContext = newContext
      }
    },
    { auto: true },
  ],
})
