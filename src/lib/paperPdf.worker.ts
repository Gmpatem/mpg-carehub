import { createPaperPdf } from '@/lib/paperPdf'
import type { PaperDocument, PaperFonts } from '@/lib/paperDocument'

const scope = self as unknown as {
  onmessage: (
    event: MessageEvent<{ paper: PaperDocument; font: PaperFonts }>,
  ) => void
  postMessage: (
    value: { bytes: Uint8Array } | { failed: true },
    transfer?: Transferable[],
  ) => void
}
scope.onmessage = (event) => {
  void createPaperPdf(event.data.paper, event.data.font).then(
    (bytes) => scope.postMessage({ bytes }, [bytes.buffer as ArrayBuffer]),
    () => scope.postMessage({ failed: true }),
  )
}
