import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { PrintPortal } from '@/components/shared/paper/PrintHost'

afterEach(() => {
  cleanup()
  document.querySelector('.print-only-portal')?.remove()
  vi.restoreAllMocks()
})

describe('automatic paper output', () => {
  it('does not report an old cancelled receipt failure against a new receipt', async () => {
    let failOld!: (error: Error) => void
    const ready = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          failOld = reject
        }),
    )
    const oldError = vi.fn(),
      newError = vi.fn(),
      done = vi.fn()
    const view = render(
      <PrintPortal
        triggerKey="old"
        autoPrint={false}
        onReady={ready}
        onOutputError={oldError}
      >
        <div>Old</div>
      </PrintPortal>,
    )
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(1))
    view.rerender(
      <PrintPortal
        triggerKey="new"
        autoPrint={false}
        onReady={async () => {}}
        onOutputError={newError}
        onAfterPrint={done}
      >
        <div>New</div>
      </PrintPortal>,
    )
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    await act(async () => {
      failOld(new Error('old receipt unavailable'))
    })
    expect(oldError).not.toHaveBeenCalled()
    expect(newError).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })
  it('downloads once without invoking the print dialog and does not repeat on a normal redraw', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const ready = vi.fn(async () => {})
    const done = vi.fn()
    const view = render(
      <PrintPortal
        triggerKey="one"
        autoPrint={false}
        onReady={ready}
        onAfterPrint={done}
      >
        <div>Receipt</div>
      </PrintPortal>,
    )
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    view.rerender(
      <PrintPortal
        triggerKey="one"
        autoPrint={false}
        onReady={ready}
        onAfterPrint={done}
      >
        <div>Receipt</div>
      </PrintPortal>,
    )
    expect(ready).toHaveBeenCalledTimes(1)
    expect(print).not.toHaveBeenCalled()
  })

  it('requests printer output only after preparing the PDF backup', async () => {
    const steps: string[] = []
    vi.spyOn(window, 'print').mockImplementation(() => {
      steps.push('print')
    })
    render(
      <PrintPortal
        triggerKey="two"
        onReady={async () => {
          steps.push('pdf')
        }}
      >
        <div>Receipt</div>
      </PrintPortal>,
    )
    await waitFor(() => expect(steps).toEqual(['pdf', 'print']))
  })

  it('reports a failed download and finishes without pretending a payment failed', async () => {
    const error = vi.fn()
    const done = vi.fn()
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    render(
      <PrintPortal
        triggerKey="bad"
        autoPrint={false}
        onReady={async () => {
          throw new Error('font unavailable')
        }}
        onOutputError={error}
        onAfterPrint={done}
      >
        <div>Receipt</div>
      </PrintPortal>,
    )
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    expect(error).toHaveBeenCalledWith('download')
    expect(print).not.toHaveBeenCalled()
  })
})
