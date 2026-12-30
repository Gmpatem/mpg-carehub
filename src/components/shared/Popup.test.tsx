import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Popup } from '@/components/shared/Popup'
import {
  clearAllScannerListeners,
  createBarcodeScannerListener,
} from '@/lib/scanner'

afterEach(() => {
  cleanup()
  clearAllScannerListeners()
  vi.restoreAllMocks()
})

it('leaves normal typing and Tab navigation to an ordinary form', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.parentElement
    },
  )
  render(
    <Popup open title="Register" closeLabel="Close" onClose={vi.fn()}>
      <input aria-label="Name" />
      <input aria-label="Phone" />
    </Popup>,
  )
  const scanner = createBarcodeScannerListener()
  scanner.attach()
  const input = screen.getByLabelText('Name')
  input.focus()
  let time = 1000
  for (const key of 'Patient name') {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'timeStamp', { value: time })
    input.dispatchEvent(event)
    time += 65
  }
  const tab = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(tab, 'timeStamp', { value: time })
  input.dispatchEvent(tab)
  expect(tab.defaultPrevented).toBe(false)
  scanner.detach()
})
