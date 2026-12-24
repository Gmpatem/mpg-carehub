import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { App } from '@/app/App'
import { isSupportedBrowser } from '@/app/BrowserCheck'
import { APP_MODULES, getEnabledModules } from '@/app/modules'

describe('App', () => {
  it('renders the hospital code prompt at / and switches language', () => {
    window.history.pushState({}, '', '/')
    render(<App />)

    expect(screen.getByText('Hospital code')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Français' }))

    expect(screen.getByText("Code de l'hôpital")).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Continuer' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'English' }))
  })

  it('excludes disabled modules from the active module list', () => {
    const toggled = APP_MODULES.map((m) =>
      m.id === 'pharmacy' ? { ...m, enabled: false } : m,
    )
    const enabled = getEnabledModules(toggled)
    expect(enabled.some((m) => m.id === 'pharmacy')).toBe(false)
    expect(enabled.length).toBe(APP_MODULES.length - 1)
  })

  it('flags browsers older than Chrome 111', () => {
    expect(
      isSupportedBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36',
      ),
    ).toBe(false)
    expect(
      isSupportedBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 Safari/537.36',
      ),
    ).toBe(true)
  })
})
