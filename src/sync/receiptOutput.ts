import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type { ComputerConfig } from '@/db/types'
import type { PaperFonts } from '@/lib/paperDocument'

export type ReceiptOutput = 'download' | 'printer'
export async function setThisComputerReceiptOutput(
  code: string,
  output: ReceiptOutput,
): Promise<void> {
  if (output !== 'download' && output !== 'printer')
    throw new Error('invalid_receipt_output')
  const db = getHospitalDb(code)
  await db.transaction('rw', db.device_settings, async () => {
    const entry = await db.device_settings.get('computer')
    const config = entry?.value as ComputerConfig | undefined
    if (config)
      await db.device_settings.put({
        key: 'computer',
        value: { ...config, receipt_output: output },
      })
  })
  notifyHospitalDbChanged(code)
}

let fontPromise: Promise<PaperFonts> | undefined
export function readReceiptFont(): Promise<PaperFonts> {
  fontPromise ??= Promise.all(
    ['/fonts/inter-pdf.ttf', '/fonts/inter-pdf-bold.ttf'].map(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error('receipt_font_unavailable')
      return new Uint8Array(await response.arrayBuffer())
    }),
  )
    .then(([regular, bold]) => ({ regular: regular!, bold: bold! }))
    .catch((error: unknown) => {
      fontPromise = undefined
      throw error
    })
  return fontPromise
}
