import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WsSearchInput,
  type InlineSearchResult,
} from '@/components/shared/WorkspaceParts'

const row = (key: string): InlineSearchResult => ({ key, label: key })

function box(
  value: string,
  resultsQuery: string,
  keys: string[],
  onSelectResult: (key: string) => void,
) {
  return (
    <WsSearchInput
      value={value}
      placeholder="Search"
      ariaLabel="Search"
      onChange={() => {}}
      results={keys.map(row)}
      resultsQuery={resultsQuery}
      emptyText="Nothing"
      onSelectResult={onSelectResult}
    />
  )
}

describe('WsSearchInput', () => {
  afterEach(cleanup)

  it('Enter waits for the results of what is typed', async () => {
    const user = userEvent.setup()
    const picked = vi.fn()
    const { rerender } = render(box('para', 'pa', ['Panadol'], picked))
    await user.click(screen.getByRole('combobox'))
    await user.keyboard('{Enter}')
    expect(picked).not.toHaveBeenCalled()
    rerender(box('para', 'para', ['Paracetamol'], picked))
    expect(picked).toHaveBeenCalledExactlyOnceWith('Paracetamol')
  })

  it('Enter in an empty field chooses nothing', async () => {
    const user = userEvent.setup()
    const picked = vi.fn()
    render(box('', '', ['Amoxicillin'], picked))
    await user.click(screen.getByRole('combobox'))
    await user.keyboard('{Enter}')
    expect(picked).not.toHaveBeenCalled()
  })

  it('arrows mark another result and Enter takes it', async () => {
    const user = userEvent.setup()
    const picked = vi.fn()
    render(box('a', 'a', ['One', 'Two', 'Three'], picked))
    await user.click(screen.getByRole('combobox'))
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    expect(
      screen.getByRole('option', { name: 'Two', selected: true }),
    ).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(picked).toHaveBeenCalledExactlyOnceWith('Two')
  })
})
