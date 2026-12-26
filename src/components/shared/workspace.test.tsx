import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Popup } from '@/components/shared/Popup'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { Segment } from '@/components/shared/Segment'
import { Fold } from '@/components/shared/Fold'
import { Pager } from '@/components/shared/Pager'
import { ToneArea } from '@/components/shared/ToneArea'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { submitExternalScan } from '@/lib/scanner'

function PopupHarness({
  onOuterScan,
  onTopScan,
}: {
  onOuterScan?: () => void
  onTopScan?: (code: string) => void
}) {
  const [outerOpen, setOuterOpen] = useState(false)
  const [innerOpen, setInnerOpen] = useState(false)
  return (
    <div>
      <button type="button" onClick={() => setOuterOpen(true)}>
        Open outer
      </button>
      <Popup
        open={outerOpen}
        title="Outer popup"
        closeLabel="Close outer"
        onClose={() => setOuterOpen(false)}
        onScan={() => onOuterScan?.()}
      >
        <button type="button" onClick={() => setInnerOpen(true)}>
          Open inner
        </button>
      </Popup>
      <Popup
        open={innerOpen}
        title="Inner popup"
        closeLabel="Close inner"
        onClose={() => setInnerOpen(false)}
        onScan={(ev) => {
          if (ev.ok) onTopScan?.(ev.code)
        }}
      >
        <button type="button">Inner action</button>
      </Popup>
    </div>
  )
}

describe('Approved workspace shared components', () => {
  it('Popup ignores backdrop click, closes only topmost on Escape, restores focus, and claims scans', async () => {
    const user = userEvent.setup()
    const outerScan = vi.fn()
    const topScan = vi.fn()
    render(<PopupHarness onOuterScan={outerScan} onTopScan={topScan} />)

    const opener = screen.getByRole('button', { name: 'Open outer' })
    await user.click(opener)
    expect(screen.getByRole('dialog', { name: 'Outer popup' })).toBeVisible()

    // Backdrop click does nothing
    const backdrop = document.querySelector('[data-slot="popup-backdrop"]')!
    await user.click(backdrop)
    expect(screen.getByRole('dialog', { name: 'Outer popup' })).toBeVisible()

    // Open stacked inner popup
    await user.click(screen.getByRole('button', { name: 'Open inner' }))
    expect(screen.getByRole('dialog', { name: 'Inner popup' })).toBeVisible()

    // Scan goes only to topmost popup
    submitExternalScan('1234567890123')
    expect(topScan).toHaveBeenCalledWith('1234567890123')
    expect(outerScan).not.toHaveBeenCalled()

    // Escape closes only inner popup
    await user.keyboard('{Escape}')
    expect(
      screen.queryByRole('dialog', { name: 'Inner popup' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Outer popup' })).toBeVisible()

    // Second Escape closes outer popup and restores focus to opener
    await user.keyboard('{Escape}')
    expect(
      screen.queryByRole('dialog', { name: 'Outer popup' }),
    ).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('Segment and MethodTiles support arrow keys, Fold toggles, Pager and RowList work', async () => {
    const user = userEvent.setup()
    const onSeg = vi.fn()
    const onMethod = vi.fn()
    const onNext = vi.fn()
    const onRow = vi.fn()

    render(
      <div>
        <Segment
          ariaLabel="Mode"
          value="find"
          onChange={onSeg}
          options={[
            { value: 'find', label: 'Find' },
            { value: 'new', label: 'New' },
          ]}
        />
        <MethodTiles
          ariaLabel="Method"
          value="cash"
          onChange={onMethod}
          options={[
            { value: 'cash', label: 'Cash' },
            { value: 'mtn', label: 'MTN MoMo' },
          ]}
        />
        <ToneArea tone="ok" label="Change">
          500 XAF
        </ToneArea>
        <Fold title="History" summary="1">
          <div>Row detail</div>
        </Fold>
        <Pager
          summary="1 of 2"
          hasPrev={false}
          hasNext
          onPrev={() => {}}
          onNext={onNext}
          prevLabel="Prev"
          nextLabel="Next"
        />
        <RowList>
          <RowListItem selected onClick={onRow}>
            <span>Alice</span>
          </RowListItem>
        </RowList>
      </div>,
    )

    await user.click(screen.getByRole('tab', { name: 'Find' }))
    await user.keyboard('{ArrowRight}')
    expect(onSeg).toHaveBeenCalledWith('new')

    await user.click(screen.getByRole('radio', { name: 'Cash' }))
    await user.keyboard('{ArrowRight}')
    expect(onMethod).toHaveBeenCalledWith('mtn')

    expect(screen.queryByText('Row detail')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /History/ }))
    expect(screen.getByText('Row detail')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(onNext).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Alice' }))
    expect(onRow).toHaveBeenCalledTimes(1)
  })
})
