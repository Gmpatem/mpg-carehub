import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WsMoneyInput } from '@/components/shared/WorkspaceParts'

let moveBalance: (value: string) => void = () => {}

function Harness() {
  const [balance, setBalance] = useState('5000')
  const [typed, setTyped] = useState<string | null>(null)
  moveBalance = setBalance
  return (
    <WsMoneyInput
      ariaLabel="Amount"
      value={typed ?? balance}
      onChange={setTyped}
    />
  )
}

describe('WsMoneyInput', () => {
  it('typing replaces the amount, also when the balance moved after the click', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByLabelText('Amount')
    await user.click(input)
    act(() => moveBalance('20000'))
    expect(input).toHaveValue('20000')
    await user.keyboard('30000')
    expect(input).toHaveValue('30000')
  })
})
