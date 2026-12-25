import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { Field } from '@/components/shared/Field'

afterEach(() => {
  cleanup()
})

function NumberHarness({
  initial,
  autoFocus = false,
}: {
  initial: string
  autoFocus?: boolean
}) {
  const [val, setVal] = useState(initial)
  return (
    <div>
      <button type="button">Before</button>
      <Field
        label="Amount"
        type="number-formatted"
        autoFocus={autoFocus}
        value={val}
        onChange={setVal}
      />
      <button type="button">After</button>
    </div>
  )
}

describe('Field (number-formatted)', () => {
  it('selects the entire number on autoFocus so real typing replaces it', async () => {
    const user = userEvent.setup()
    render(<NumberHarness initial="5000" autoFocus />)
    const input = screen.getByLabelText('Amount') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    await user.keyboard('3000')
    expect(input.value).toBe('3000')
  })

  it('selects the entire number after stripping separators on Tab focus and click, while second click places cursor normally', async () => {
    const user = userEvent.setup()
    render(<NumberHarness initial="5000" />)
    const input = screen.getByLabelText('Amount') as HTMLInputElement
    expect(input.value).toBe('5,000')

    await user.tab() // -> Before
    await user.tab() // -> Amount
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('5000')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(4)

    await user.keyboard('3000')
    expect(input.value).toBe('3000')

    // Move away and click back -> selects all again so typing replaces
    await user.tab()
    expect(input.value).toBe('3,000')
    await user.click(input)
    expect(input.value).toBe('3000')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(4)

    // Second click inside already-focused input collapses selection normally
    await user.click(input)
    input.setSelectionRange(1, 1)
    await user.keyboard('9')
    expect(input.value).toBe('39000')
  })
})
