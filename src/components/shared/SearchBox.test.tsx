import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'

afterEach(() => {
  cleanup()
})

describe('SearchBox Item 4 fixes', () => {
  it('waits for fresh results matching current text before Enter selects', () => {
    const onSelect = vi.fn()
    function Harness({
      results,
      resultsQuery,
    }: {
      results: SearchBoxResult[]
      resultsQuery: string
    }) {
      const [val, setVal] = useState('')
      return (
        <SearchBox
          label="Add item"
          placeholder="Search"
          value={val}
          onChange={setVal}
          results={results}
          resultsQuery={resultsQuery}
          onSelect={onSelect}
          emptyText="No matches"
        />
      )
    }

    const { rerender } = render(
      <Harness
        results={[{ id: 'ward', name: 'Shared ward', trailing: '5,000' }]}
        resultsQuery=""
      />,
    )

    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'para' } })
    // Results are still stale (resultsQuery is still '')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()

    // Now fresh results for 'para' arrive
    rerender(
      <Harness
        results={[{ id: 'para', name: 'Paracetamol', trailing: '200' }]}
        resultsQuery="para"
      />,
    )
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'para' }),
    )
  })

  it('adds nothing when Enter waits for fresh results that come back empty', () => {
    const onSelect = vi.fn()
    function Harness({
      results,
      resultsQuery,
    }: {
      results: SearchBoxResult[]
      resultsQuery: string
    }) {
      const [val, setVal] = useState('')
      return (
        <SearchBox
          label="Add item"
          placeholder="Search"
          value={val}
          onChange={setVal}
          results={results}
          resultsQuery={resultsQuery}
          onSelect={onSelect}
          emptyText="No matches"
        />
      )
    }

    const { rerender } = render(
      <Harness
        results={[{ id: 'ward', name: 'Shared ward', trailing: '5,000' }]}
        resultsQuery=""
      />,
    )

    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: '6291234567890' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()

    rerender(<Harness results={[]} resultsQuery="6291234567890" />)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not change selection when a stationary mouse rests over another row', () => {
    const onSelect = vi.fn()
    render(
      <SearchBox
        label="Add item"
        placeholder="Search"
        value="a"
        onChange={() => {}}
        results={[
          { id: '1', name: 'Alpha' },
          { id: '2', name: 'Beta' },
        ]}
        resultsQuery="a"
        onSelect={onSelect}
        emptyText="No matches"
      />,
    )

    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    expect(options[1]).toHaveAttribute('aria-selected', 'false')

    // Stationary mouseEnter under cursor must NOT change active option
    fireEvent.mouseEnter(options[1])
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    expect(options[1]).toHaveAttribute('aria-selected', 'false')

    // First mouseMove establishes pointer position; moving to another point changes selection
    fireEvent.mouseMove(options[0], { clientX: 100, clientY: 100 })
    fireEvent.mouseMove(options[1], { clientX: 100, clientY: 140 })
    expect(options[1]).toHaveAttribute('aria-selected', 'true')
  })
})
