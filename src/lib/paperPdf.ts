import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib'
import type { PaperCell, PaperDocument, PaperFonts } from '@/lib/paperDocument'

type MeasureText = (text: string, font: PDFFont, size: number) => number

/** Word wrapping also splits long identifiers, so text never leaves the paper. */
function wrap(
  text: string,
  font: PDFFont,
  size: number,
  width: number,
  measure: MeasureText,
): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const candidate = line ? `${line} ${word}` : word
    if (measure(candidate, font, size) <= width) {
      line = candidate
      continue
    }
    if (line) {
      lines.push(line)
      line = ''
    }
    if (measure(word, font, size) <= width) {
      line = word
      continue
    }
    for (const char of word) {
      if (line && measure(line + char, font, size) > width) {
        lines.push(line)
        line = ''
      }
      line += char
    }
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines.length ? lines : ['']
}

/** Lazy-loaded PDF creation uses the bundled font, including accents and currency characters. */
export async function createPaperPdf(
  paper: PaperDocument,
  fontBytes: PaperFonts,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  // Static fonts avoid missing glyphs from variable-font subsetting in PDF readers.
  pdf.registerFontkit(fontkit)
  const regular = await pdf.embedFont(fontBytes.regular, { subset: true })
  const bold = await pdf.embedFont(fontBytes.bold, { subset: true })
  // Font shaping is expensive. Reuse exact measurements within this document;
  // font, size and complete text remain part of the key, preserving kerning.
  const measurements = new Map<PDFFont, Map<number, Map<string, number>>>()
  const measure: MeasureText = (text, font, size) => {
    let sizes = measurements.get(font)
    if (!sizes) measurements.set(font, (sizes = new Map()))
    let texts = sizes.get(size)
    if (!texts) sizes.set(size, (texts = new Map()))
    let width = texts.get(text)
    if (width === undefined) {
      width = font.widthOfTextAtSize(text, size)
      texts.set(text, width)
    }
    return width
  }
  const fontOf = (cell: PaperCell) => (cell.bold ? bold : regular)
  const usable = paper.width - paper.padding * 2
  const gap = regular.sizeAtHeight(2)
  const rows: {
    cells: PaperCell[]
    widths: number[]
    lines: string[][]
    height: number
    columnGap: number
    rule?: boolean
  }[] = []
  const addRow = (cells: PaperCell[], widths: number[], columnGap = 0) => {
    const lines = cells.map((c, i) =>
      wrap(c.text, fontOf(c), c.size, widths[i]!, measure),
    )
    const height =
      Math.max(...lines.map((line) => line.length)) *
        Math.max(...cells.map((c) => c.size * 1.4)) +
      gap
    rows.push({ cells, widths, lines, height, columnGap })
  }
  for (const block of paper.blocks) {
    if (block.kind === 'rule') {
      rows.push({
        cells: [],
        widths: [],
        lines: [],
        height: gap * 4,
        columnGap: 0,
        rule: true,
      })
    } else if (block.kind === 'table') {
      const columns = Math.max(...block.rows.map((r) => r.length))
      const widths = Array.from({ length: columns }, (_, i) =>
        i === 0
          ? 0
          : Math.min(
              usable / (columns + 1),
              Math.max(
                ...block.rows.map((r) => {
                  const c = r[i]
                  return c ? measure(c.text, fontOf(c), c.size) + gap * 2 : 0
                }),
              ),
            ),
      )
      widths[0] = usable - widths.reduce((a, b) => a + b, 0)
      block.rows.forEach((r) => addRow(r, widths))
    } else {
      const cells = block.cells
      const value = cells[1]
      const valueWidth = value
        ? Math.min(usable / 2, measure(value.text, fontOf(value), value.size))
        : 0
      addRow(
        cells,
        value ? [usable - valueWidth - gap * 2, valueWidth] : [usable],
        value ? gap * 2 : 0,
      )
    }
  }
  const fullHeight =
    rows.reduce((sum, r) => sum + r.height, 0) + paper.padding * 2
  const pageHeight = Math.min(
    Math.max(fullHeight, paper.padding * 4),
    paper.maxHeight,
  )
  let page: PDFPage = pdf.addPage([paper.width, pageHeight])
  let y = pageHeight - paper.padding
  const newPage = () => {
    page = pdf.addPage([paper.width, pageHeight])
    y = pageHeight - paper.padding
  }
  for (const row of rows) {
    if (row.rule) {
      if (y - row.height < paper.padding) newPage()
      y -= row.height / 2
      page.drawLine({
        start: { x: paper.padding, y },
        end: { x: paper.width - paper.padding, y },
        thickness: 0.5,
      })
      y -= row.height / 2
      continue
    }
    const lineHeight = Math.max(...row.cells.map((c) => c.size * 1.4))
    const count = Math.max(...row.lines.map((l) => l.length))
    for (let i = 0; i < count; i += 1) {
      if (y - lineHeight < paper.padding) newPage()
      let x = paper.padding
      row.cells.forEach((c, column) => {
        const text = row.lines[column]![i]
        const width = row.widths[column]!
        if (text) {
          const textWidth = measure(text, fontOf(c), c.size)
          const align = column > 0 ? 'right' : c.align
          const offset =
            align === 'right'
              ? width - textWidth
              : align === 'center'
                ? (width - textWidth) / 2
                : 0
          page.drawText(text, {
            x: x + offset,
            y: y - c.size,
            size: c.size,
            font: fontOf(c),
          })
        }
        x += width + row.columnGap
      })
      y -= lineHeight
    }
    y -= gap
  }
  return pdf.save()
}
