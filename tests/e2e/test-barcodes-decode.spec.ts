import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { expect, test } from './helpers/artifactTest.js'

const require = createRequire(import.meta.url)

function loadZxingReader() {
  const pnpmDir = path.resolve(process.cwd(), 'node_modules/.pnpm')
  const zxingPkg = fs
    .readdirSync(pnpmDir)
    .find((entry) => entry.startsWith('zxing-wasm@'))
  if (!zxingPkg) {
    throw new Error('zxing-wasm package not found in node_modules/.pnpm')
  }
  const pkgRoot = path.join(pnpmDir, zxingPkg, 'node_modules/zxing-wasm')
  const readerPath = path.join(pkgRoot, 'dist/cjs/reader/index.js')
  const wasmPath = path.join(pkgRoot, 'dist/reader/zxing_reader.wasm')
  const mod = require(readerPath) as {
    prepareZXingModule: (options: {
      overrides?: { wasmBinary?: Uint8Array }
      fireImmediately?: boolean
    }) => void
    readBarcodes: (
      input: Uint8Array | Buffer | Blob,
      options?: { formats?: string[]; tryHarder?: boolean },
    ) => Promise<Array<{ text: string; format: string }>>
  }
  const wasmBytes = fs.readFileSync(wasmPath)
  mod.prepareZXingModule({
    overrides: {
      wasmBinary: new Uint8Array(wasmBytes),
    },
    fireImmediately: true,
  })
  return mod
}

test('docs/test-barcodes.html renders real barcodes decodable by zxing-wasm', async ({
  page,
}) => {
  const htmlPath = path.resolve(process.cwd(), 'docs/test-barcodes.html')
  await page.goto(`file:///${htmlPath.replace(/\\/g, '/')}`)

  const expected = [
    { id: 'bc-1', text: '03700012345676', format: 'ITF' },
    { id: 'bc-2', text: '03700012345683', format: 'ITF' },
    { id: 'bc-3', text: '03700012345690', format: 'ITF' },
    {
      id: 'dm-1',
      text: '01037000123456901727120010LOT2027A',
      format: 'DataMatrix',
    },
  ]

  const { readBarcodes } = loadZxingReader()

  for (const item of expected) {
    const svg = page.locator(`svg#${item.id}`)
    await expect(svg).toBeVisible()
    const pngBuffer = await svg.screenshot({ type: 'png' })
    const decoded = await readBarcodes(
      new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }),
      {
        formats: [
          'EAN-13',
          'EAN-8',
          'UPC-A',
          'UPC-E',
          'Code128',
          'ITF',
          'DataMatrix',
          'QRCode',
        ],
        tryHarder: true,
      },
    )
    expect(decoded.length, `Expected ${item.id} to decode`).toBeGreaterThan(0)
    expect(decoded[0].text, `Decoded text for ${item.id}`).toBe(item.text)
    expect(decoded[0].format, `Decoded format for ${item.id}`).toBe(item.format)
  }
})
