import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/app/App'
import { Choice } from '@/components/shared/Choice'
import {
  EntryTable,
  type EntryTableColumn,
  type EntryTableRowState,
} from '@/components/shared/EntryTable'
import {
  createFeedbackStore,
  FeedbackViewport,
} from '@/components/shared/FeedbackHost'
import { Money } from '@/components/shared/Money'
import { PinField } from '@/components/shared/PinField'
import { ScanResult } from '@/components/shared/ScanResult'
import { Toast } from '@/components/shared/Toast'
import { Button } from '@/components/ui/button'

interface RowItem {
  id: string
  name: string
  price: string
}

function Stamp({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.dataset.renderCount = String(Number(el.dataset.renderCount ?? '0') + 1)
  })
  return <span ref={ref} data-testid={`entry-stamp-${id}`} />
}

function EntryTable100Harness() {
  const [rows, setRows] = useState<RowItem[]>(() =>
    Array.from({ length: 100 }, (_, i) => ({
      id: `r-${i + 1}`,
      name: `Service ${i + 1}`,
      price: String((i + 1) * 100),
    })),
  )

  const columns = useMemo<readonly EntryTableColumn<RowItem>[]>(
    () => [
      {
        key: 'name',
        header: 'Service',
        getValue: (r) => r.name,
        onChange: (rowId, val) =>
          setRows((prev) =>
            prev.map((r) => (r.id === rowId ? { ...r, name: val } : r)),
          ),
      },
      {
        key: 'price',
        header: 'Price',
        getValue: (r) => r.price,
        onChange: (rowId, val) =>
          setRows((prev) =>
            prev.map((r) => (r.id === rowId ? { ...r, price: val } : r)),
          ),
      },
    ],
    [],
  )

  const getRowState = useCallback(
    (): EntryTableRowState => ({ status: 'saved', statusLabel: 'Saved' }),
    [],
  )

  const renderExtra = useCallback((row: RowItem) => <Stamp id={row.id} />, [])

  return (
    <EntryTable
      columns={columns}
      rows={rows}
      getRowState={getRowState}
      statusHeader="Status"
      renderStatusExtra={renderExtra}
    />
  )
}

describe('Shared components review requirements', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('redraws only the changed row in a 100-row EntryTable', () => {
    render(<EntryTable100Harness />)

    for (let i = 1; i <= 100; i++) {
      expect(screen.getByTestId(`entry-stamp-r-${i}`)).toHaveAttribute(
        'data-render-count',
        '1',
      )
    }

    fireEvent.change(screen.getByLabelText('Price 15'), {
      target: { value: '9999' },
    })

    expect(screen.getByTestId('entry-stamp-r-15')).toHaveAttribute(
      'data-render-count',
      '2',
    )
    for (let i = 1; i <= 100; i++) {
      if (i === 15) continue
      expect(screen.getByTestId(`entry-stamp-r-${i}`)).toHaveAttribute(
        'data-render-count',
        '1',
      )
    }
  })

  it('inherits parent size and weight in Money normal size', () => {
    render(
      <div data-testid="money-parent" className="text-2xl font-bold">
        <Money amount={15000} currency="XAF" />
      </div>,
    )
    const moneySpan = screen.getByText('15,000')
    expect(moneySpan.className).toContain('tabular-nums')
    expect(moneySpan.className).not.toContain('text-base')
    expect(moneySpan.className).not.toContain('font-normal')
  })

  it('does not restart Toast or ScanResult timers on parent redraws and re-triggers identical scans', () => {
    vi.useFakeTimers()
    const onToastClose = vi.fn()
    const onScanClose = vi.fn()

    const { rerender } = render(
      <>
        <Toast
          open
          eventKey={1}
          message="Saved"
          onClose={() => onToastClose()}
        />
        <ScanResult
          open
          eventKey={1}
          kind="ok"
          title="Checked"
          onClose={() => onScanClose()}
        />
      </>,
    )

    // Parent re-renders every second with fresh inline onClose callbacks.
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    rerender(
      <>
        <Toast
          open
          eventKey={1}
          message="Saved"
          onClose={() => onToastClose()}
        />
        <ScanResult
          open
          eventKey={1}
          kind="ok"
          title="Checked"
          onClose={() => onScanClose()}
        />
      </>,
    )
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    // ScanResult stays 3000ms total -> closed at 3000ms despite redraw at 1500ms.
    expect(onScanClose).toHaveBeenCalledTimes(1)
    expect(onToastClose).toHaveBeenCalledTimes(0)

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    // Toast stays 4000ms total -> closed at 4000ms despite redraw at 1500ms.
    expect(onToastClose).toHaveBeenCalledTimes(1)

    // Two identical scans in a row with incremented eventKey trigger a fresh 3000ms timer.
    rerender(
      <ScanResult
        open
        eventKey={2}
        kind="ok"
        title="Checked"
        onClose={() => onScanClose()}
      />,
    )
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(onScanClose).toHaveBeenCalledTimes(2)
  })

  it('reuses a single AudioContext across multiple ScanResult tones', () => {
    vi.useFakeTimers()
    const oscStart = vi.fn()
    const oscStop = vi.fn()
    const ctorSpy = vi.fn()

    class MockAudioContext {
      state = 'running'
      currentTime = 0
      destination = {}
      constructor() {
        ctorSpy()
      }
      resume = vi.fn().mockResolvedValue(undefined)
      createOscillator() {
        return {
          frequency: { value: 0 },
          connect: vi.fn(),
          start: oscStart,
          stop: oscStop,
        }
      }
      createGain() {
        return {
          gain: { value: 0 },
          connect: vi.fn(),
        }
      }
    }

    vi.stubGlobal('AudioContext', MockAudioContext)

    const { rerender } = render(
      <ScanResult open eventKey={1} kind="ok" title="Scan 1" playSound />,
    )
    rerender(
      <ScanResult open eventKey={2} kind="ok" title="Scan 1" playSound />,
    )
    rerender(
      <ScanResult open eventKey={3} kind="warn" title="Scan 2" playSound />,
    )

    expect(ctorSpy).toHaveBeenCalledTimes(1)
    expect(oscStart).toHaveBeenCalledTimes(4)
  })

  it('stacks up to 3 toasts, keeps failure toast until closed, and displays ScanResult independently', () => {
    const store = createFeedbackStore()
    render(<FeedbackViewport store={store} />)

    act(() => {
      store.showToast({ message: 'One' })
      store.showToast({ message: 'Two' })
      store.showToast({ message: 'Three' })
      store.showToast({ message: 'Four' })
    })
    expect(screen.queryByText('One')).toBeNull()
    expect(screen.getByText('Two')).toBeInTheDocument()
    expect(screen.getByText('Three')).toBeInTheDocument()
    expect(screen.getByText('Four')).toBeInTheDocument()

    act(() => {
      store.showScan({ kind: 'ok', title: 'Paracetamol checked.' })
    })
    expect(screen.getByText('Four')).toBeInTheDocument()
    expect(screen.getByText('Paracetamol checked.')).toBeInTheDocument()

    act(() => {
      store.showToast({
        tone: 'bad',
        message: 'Failed to save',
        detail: 'Not enough money',
      })
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to save')
  })

  it('returns focus to the hospital code field after empty submit and renders product name once', () => {
    window.history.pushState({}, '', '/')
    render(<App />)

    expect(screen.getAllByText('MPG Care Hub')).toHaveLength(1)

    const input = screen.getByLabelText('Hospital code')
    input.blur()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: '   ' } })
    input.blur()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(document.activeElement).toBe(input)
  })

  it('shows working ring on Button only after 300 ms while locking clicks immediately', () => {
    vi.useFakeTimers()

    function LoadingHarness() {
      const [loading, setLoading] = useState(false)
      return (
        <Button
          type="button"
          variant="main"
          loading={loading}
          loadingLabel="Saving…"
          onClick={() => setLoading(true)}
        >
          Save
        </Button>
      )
    }

    render(<LoadingHarness />)
    const btn = screen.getByRole('button', { name: 'Save' })
    fireEvent.click(btn)

    expect(btn).toBeDisabled()
    expect(btn).not.toHaveAttribute('data-working', 'true')
    expect(screen.queryByText('Saving…')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(btn).not.toHaveAttribute('data-working', 'true')
    expect(screen.queryByText('Saving…')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(50)
    })
    expect(btn).toHaveAttribute('data-working', 'true')
    expect(screen.getByText('Saving…')).toBeVisible()
  })

  it('clears and focuses PinField after an error and uses 8 px box gap', () => {
    function PinHarness() {
      const [pin, setPin] = useState('')
      const [error, setError] = useState<string | undefined>()
      return (
        <PinField
          label="PIN"
          value={pin}
          onChange={setPin}
          onComplete={() => setError('Wrong PIN. 3 tries left.')}
          error={error}
        />
      )
    }

    const { container } = render(<PinHarness />)
    const boxRow = container.querySelector('[data-slot="pin-field"] > div')
    expect(boxRow?.className).toContain('gap-2')
    expect(boxRow?.className).not.toContain('gap-3')

    const input = screen.getByLabelText('PIN')
    input.focus()
    fireEvent.change(input, { target: { value: '1234' } })

    expect(screen.getByText('Wrong PIN. 3 tries left.')).toBeInTheDocument()
    expect((input as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(input)
  })

  it('supports arrow keys and one Tab stop in Choice', () => {
    function ChoiceHarness() {
      const [val, setVal] = useState('cash')
      return (
        <Choice
          ariaLabel="Payment method"
          value={val}
          onChange={setVal}
          options={[
            { value: 'cash', label: 'Cash' },
            { value: 'mtn', label: 'MTN MoMo' },
            { value: 'orange', label: 'Orange Money', disabled: true },
            { value: 'card', label: 'Bank' },
          ]}
        />
      )
    }

    render(<ChoiceHarness />)
    const cash = screen.getByRole('radio', { name: 'Cash' })
    const mtn = screen.getByRole('radio', { name: 'MTN MoMo' })
    const orange = screen.getByRole('radio', { name: 'Orange Money' })
    const bank = screen.getByRole('radio', { name: 'Bank' })

    expect(cash).toHaveAttribute('tabindex', '0')
    expect(mtn).toHaveAttribute('tabindex', '-1')
    expect(orange).toHaveAttribute('tabindex', '-1')
    expect(bank).toHaveAttribute('tabindex', '-1')

    cash.focus()
    fireEvent.keyDown(cash, { key: 'ArrowRight' })
    expect(mtn).toHaveAttribute('aria-checked', 'true')
    expect(mtn).toHaveAttribute('tabindex', '0')
    expect(cash).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement).toBe(mtn)

    // Skips disabled 'orange' option
    fireEvent.keyDown(mtn, { key: 'ArrowRight' })
    expect(bank).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(bank)

    // Wraps to first
    fireEvent.keyDown(bank, { key: 'ArrowRight' })
    expect(cash).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(cash)

    // ArrowLeft wraps back to last enabled
    fireEvent.keyDown(cash, { key: 'ArrowLeft' })
    expect(bank).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(bank)
  })
})
