/** A translated paper, ready for either printing or PDF output. No clinical data is read here. */
export interface PaperCell {
  text: string
  size: number
  bold: boolean
  align: 'left' | 'right' | 'center'
}
export type PaperBlock =
  | { kind: 'rule' }
  | { kind: 'text'; cells: PaperCell[] }
  | { kind: 'table'; rows: PaperCell[][] }
export interface PaperDocument {
  width: number
  padding: number
  maxHeight: number
  blocks: PaperBlock[]
}

export interface PaperFonts {
  regular: Uint8Array
  bold: Uint8Array
}

/** Capture the existing rendered paper, including its translated labels and formatted amounts. */
export function readPaperDocument(root: HTMLElement): PaperDocument {
  const paper = root.querySelector<HTMLElement>('.paper-receipt')
  if (!paper) throw new Error('receipt_missing')
  const style = getComputedStyle(paper)
  const cell = (element: Element): PaperCell => {
    const css = getComputedStyle(element)
    return {
      text: (element.textContent ?? '').replace(/[\t\r\n ]+/g, ' ').trim(),
      size: parseFloat(css.fontSize || style.fontSize) * 0.75,
      bold: Number(css.fontWeight) >= 600 || element.tagName === 'TH',
      align:
        css.textAlign === 'center'
          ? 'center'
          : css.textAlign === 'right'
            ? 'right'
            : 'left',
    }
  }
  const blocks: PaperBlock[] = []
  const visit = (element: Element) => {
    if (element.tagName === 'HR') {
      blocks.push({ kind: 'rule' })
    } else if (element.tagName === 'TABLE') {
      blocks.push({
        kind: 'table',
        rows: Array.from(element.querySelectorAll('tr'), (row) =>
          Array.from(row.children, cell),
        ),
      })
    } else if (
      element.classList.contains('paper-receipt-row') ||
      element.classList.contains('paper-receipt-total')
    ) {
      blocks.push({ kind: 'text', cells: Array.from(element.children, cell) })
    } else if (element.children.length > 0) {
      Array.from(element.children).forEach(visit)
    } else {
      const value = cell(element)
      if (value.text) blocks.push({ kind: 'text', cells: [value] })
    }
  }
  Array.from(paper.children).forEach(visit)
  const width = parseFloat(style.width) * 0.75
  const padding = parseFloat(style.paddingLeft) * 0.75
  if (!Number.isFinite(width) || width <= padding * 2)
    throw new Error('receipt_size_invalid')
  return {
    width,
    padding,
    maxHeight:
      parseFloat(style.getPropertyValue('--receipt-pdf-page-height')) * 0.75,
    blocks,
  }
}

export function receiptFilename(number: string): string {
  return `${number.replace(/[^\p{L}\p{N}_.-]/gu, '_') || 'receipt'}.pdf`
}
