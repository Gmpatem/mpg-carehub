import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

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

test('pressing Update now in one window reloads only that window', async ({
  context,
}) => {
  let swVersion = 'v1'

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
        // Fall through to index.html for directory paths
      }
    }

    if (urlPath.startsWith('/brand/')) {
      res.writeHead(404)
      res.end('Not found')
      return
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(readFileSync(path.join(distDir, 'index.html')))
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 4199
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    const pageA = await context.newPage()
    const pageB = await context.newPage()

    await pageA.goto(`${baseUrl}/h/palm-valley/`)
    await pageB.goto(`${baseUrl}/h/palm-valley/`)

    await expect(pageA.getByRole('heading', { name: 'Cashier' })).toBeVisible()
    await expect(pageB.getByRole('heading', { name: 'Cashier' })).toBeVisible()

    // Ensure SW v1 is active and controlling both windows before triggering v2.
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
    await expect(pageA.getByRole('heading', { name: 'Cashier' })).toBeVisible()
    await expect(pageB.getByRole('heading', { name: 'Cashier' })).toBeVisible()

    // Mark window B so any unexpected reload is caught.
    await pageB.evaluate(() => {
      ;(window as unknown as { __windowBAlive: boolean }).__windowBAlive = true
    })

    // Publish v2 and trigger update check on both windows.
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

    // Click Update now in window A -> A reloads, B stays alive and keeps the notice.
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

    // Now click Update now in window B -> B reloads and clears the notice.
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
  }
})
