import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { App } from './App'

describe('App', () => {
  it('renders the setup confirmation text', () => {
    render(<App />)

    expect(
      screen.getByText('MPG Care Hub setup is working'),
    ).toBeInTheDocument()
  })
})
