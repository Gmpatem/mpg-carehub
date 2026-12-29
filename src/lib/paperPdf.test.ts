import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import fontkit from '@pdf-lib/fontkit'
import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFRawStream,
  decodePDFRawStream,
} from 'pdf-lib'
import { createPaperPdf } from '@/lib/paperPdf'
import {
  readPaperDocument,
  receiptFilename,
  type PaperDocument,
} from '@/lib/paperDocument'

const font = {
  regular: new Uint8Array(readFileSync('public/fonts/inter-pdf.ttf')),
  bold: new Uint8Array(readFileSync('public/fonts/inter-pdf-bold.ttf')),
}
const paper: PaperDocument = {
  width: 226.77,
  padding: 11.34,
  maxHeight: 841.89,
  blocks: [
    {
      kind: 'text',
      cells: [
        {
          text: 'Reçu C1-00001 · Élodie N’Gué',
          size: 10,
          bold: true,
          align: 'center',
        },
      ],
    },
    {
      kind: 'text',
      cells: [
        { text: 'Reste à payer', size: 10, bold: true, align: 'left' },
        { text: '1\u202f250 XAF', size: 10, bold: true, align: 'right' },
      ],
    },
  ],
}

describe('receipt PDF output', () => {
  it('embeds visible outlines for every printed letter and digit in both weights', async () => {
    const text =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 · Reçu Élodie N’Gué 1 250 XAF'
    const pdf = await PDFDocument.load(
      await createPaperPdf(
        {
          ...paper,
          blocks: [false, true].map((bold) => ({
            kind: 'text' as const,
            cells: [{ text, size: 10, bold, align: 'left' as const }],
          })),
        },
        font,
      ),
    )
    let checked = 0
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFDict) || !object.has(PDFName.of('ToUnicode')))
        continue
      const unicodeStream = object.lookup(PDFName.of('ToUnicode'))
      if (!(unicodeStream instanceof PDFRawStream))
        throw new Error('missing character map')
      const cmap = new TextDecoder().decode(
        decodePDFRawStream(unicodeStream).decode(),
      )
      const descendant = object
        .lookup(PDFName.of('DescendantFonts'), PDFArray)
        .lookup(0, PDFDict)
      const descriptor = descendant.lookup(
        PDFName.of('FontDescriptor'),
        PDFDict,
      )
      const fontStream = descriptor.lookup(PDFName.of('FontFile2'))
      if (!(fontStream instanceof PDFRawStream))
        throw new Error('missing embedded font')
      const face = fontkit.create(decodePDFRawStream(fontStream).decode())
      for (const match of cmap.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) {
        const value = String.fromCharCode(
          ...(match[2]!.match(/.{4}/g) ?? []).map((hex) => parseInt(hex, 16)),
        )
        if (!/[\p{L}\p{N}]/u.test(value)) continue
        expect(
          face.getGlyph(parseInt(match[1]!, 16)).path.toSVG().length,
          `outline for ${value}`,
        ).toBeGreaterThan(0)
        checked += 1
      }
    }
    expect(checked).toBeGreaterThan(40)
  })
  it('creates a readable PDF with the bundled font and French names, punctuation and narrow spaces', async () => {
    const bytes = await createPaperPdf(paper, font)
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    const loaded = await PDFDocument.load(bytes)
    expect(loaded.getPageCount()).toBe(1)
    expect(loaded.getPage(0).getWidth()).toBeCloseTo(paper.width)
    expect(loaded.getPage(0).getHeight()).toBeLessThan(paper.maxHeight)
    expect(
      loaded
        .getPage(0)
        .node.Resources()
        ?.lookup(PDFName.of('Font'), PDFDict)
        .keys().length,
    ).toBeGreaterThan(0)
  })

  it('paginates long receipts instead of clipping items', async () => {
    const longPaper: PaperDocument = {
      ...paper,
      blocks: [
        ...paper.blocks,
        {
          kind: 'table',
          rows: Array.from({ length: 120 }, (_, index) => [
            {
              text: `Article ${index + 1} avec un nom assez long pour passer à la ligne`,
              size: 9,
              bold: false,
              align: 'left' as const,
            },
            { text: '1', size: 9, bold: false, align: 'right' as const },
            { text: '1 250', size: 9, bold: false, align: 'right' as const },
          ]),
        },
      ],
    }
    const loaded = await PDFDocument.load(await createPaperPdf(longPaper, font))
    expect(loaded.getPageCount()).toBeGreaterThan(2)
    expect(
      loaded
        .getPages()
        .every(
          (page) =>
            page.getWidth() === paper.width &&
            page.getHeight() <= paper.maxHeight,
        ),
    ).toBe(true)
  })

  it('captures the existing translated paper and sanitizes file names', () => {
    const root = document.createElement('div')
    root.innerHTML =
      '<div class="paper-receipt" style="width:302.36px;padding:15.12px;font-size:11px;--receipt-pdf-page-height:1122.52px"><div>Hôpital de test</div><hr><div class="paper-receipt-row"><span>Date</span><span>29/12/2026</span></div><table><tbody><tr><td>Consultation</td><td>2 000</td></tr></tbody></table></div>'
    document.body.appendChild(root)
    const captured = readPaperDocument(root)
    expect(captured.width).toBeCloseTo(paper.width)
    expect(captured.blocks).toMatchObject([
      { kind: 'text', cells: [{ text: 'Hôpital de test' }] },
      { kind: 'rule' },
      { kind: 'text', cells: [{ text: 'Date' }, { text: '29/12/2026' }] },
      { kind: 'table', rows: [[{ text: 'Consultation' }, { text: '2 000' }]] },
    ])
    expect(receiptFilename('../../C1/00001')).toBe('.._.._C1_00001.pdf')
    expect(receiptFilename('')).toBe('receipt.pdf')
    root.remove()
  })
})
