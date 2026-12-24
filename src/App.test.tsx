import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '@/app/App'
import { isSupportedBrowser } from '@/app/BrowserCheck'
import { getEnabledMenuItems } from '@/app/modules'

afterEach(async () => {
  cleanup()
  await new Promise((r) => setTimeout(r, 0))
})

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

  it('switches pharmacy and inventory together and removes their menu items and routes', async () => {
    const withoutPharmacy = {
      cashier: true,
      patients: true,
      pharmacy: false,
      inventory: true,
      reports: true,
      settings: true,
    }
    const enabled = getEnabledMenuItems(withoutPharmacy)
    expect(enabled.some((m) => m.id === 'pharmacy')).toBe(false)
    expect(enabled.some((m) => m.id === 'stock')).toBe(false)
    expect(enabled.some((m) => m.id === 'close-day')).toBe(true)
    expect(enabled.some((m) => m.id === 'admitted')).toBe(true)

    window.localStorage.setItem(
      'mpg-carehub:brand:palm-valley',
      JSON.stringify({
        code: 'palm-valley',
        name: 'Palm Valley Hospital',
        shortName: 'Palm Valley',
        colour: 'blue',
      }),
    )
    window.history.pushState({}, '', '/h/palm-valley/pharmacy')
    render(
      <App
        modules={withoutPharmacy}
        initialUnlockedStaff={{
          staff_id: 'staff-1',
          user_id: 'user-1',
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier', 'pharmacist', 'storekeeper', 'admin'],
          pin_salt: 's',
          pin_hash: 'h',
          failed_pin_attempts: 0,
          pin_lockout_until: null,
          last_unlocked_at: '2026-12-24T10:00:00.000Z',
          last_password_auth_at: '2026-12-24T10:00:00.000Z',
          session_expired: false,
          session_storage_key: 'test-key',
        }}
      />,
    )

    await waitFor(() => {
      expect(window.location.pathname).toBe('/h/palm-valley/cashier')
    })
    expect(screen.queryByRole('link', { name: 'Pharmacy' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Stock' })).toBeNull()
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
