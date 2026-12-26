function amountInput(target: EventTarget | null): HTMLInputElement | null {
  return target instanceof HTMLInputElement &&
    (target.inputMode === 'numeric' || target.inputMode === 'decimal')
    ? target
    : null
}

function allSelected(input: HTMLInputElement): boolean {
  return input.selectionStart === 0 && input.selectionEnd === input.value.length
}

/**
 * The first click into a filled amount marks all of it, so that typing replaces it.
 * A second click puts the cursor where the person clicks. One place for every
 * amount and quantity field in the app.
 */
export function installAmountFieldSelect(doc: Document = document): () => void {
  let firstClickIn: HTMLInputElement | null = null
  const onMouseDown = (event: MouseEvent) => {
    const input = amountInput(event.target)
    firstClickIn =
      input && (doc.activeElement !== input || allSelected(input))
        ? input
        : null
  }
  const onMouseUp = () => {
    const input = firstClickIn
    firstClickIn = null
    // A person who drags over a part of the amount keeps that part.
    if (input && input.selectionStart === input.selectionEnd) input.select()
  }
  doc.addEventListener('mousedown', onMouseDown, true)
  doc.addEventListener('mouseup', onMouseUp)
  return () => {
    doc.removeEventListener('mousedown', onMouseDown, true)
    doc.removeEventListener('mouseup', onMouseUp)
  }
}
