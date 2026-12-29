import type { PaperDocument, PaperFonts } from '@/lib/paperDocument'

/** Font parsing and long-receipt layout must not freeze the cashier's next transaction. */
export function createPaperPdfOffThread(
  paper: PaperDocument,
  font: PaperFonts,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./paperPdf.worker.ts', import.meta.url),
      { type: 'module' },
    )
    const stop = () => {
      window.clearTimeout(timeout)
      worker.terminate()
    }
    const timeout = window.setTimeout(() => {
      stop()
      reject(new Error('receipt_output_timeout'))
    }, 60000)
    worker.onmessage = (
      event: MessageEvent<{ bytes?: Uint8Array; failed?: boolean }>,
    ) => {
      stop()
      if (event.data.bytes) resolve(event.data.bytes)
      else reject(new Error('receipt_output_failed'))
    }
    worker.onerror = () => {
      stop()
      reject(new Error('receipt_output_failed'))
    }
    worker.postMessage({ paper, font })
  })
}
