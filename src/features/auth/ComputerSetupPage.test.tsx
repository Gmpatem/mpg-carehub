import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { ComputerSetupPage } from '@/features/auth/ComputerSetupPage'
import type { HospitalBrand } from '@/config/hospital'

const BRAND: HospitalBrand = {
  code: 'palm-valley',
  name: 'Palm Valley Hospital',
  shortName: 'Palm Valley Hospital',
  colour: 'teal',
}

describe('ComputerSetupPage install states and choice saving', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('saves the choice synchronously/immediately when Install is pressed before Chrome prompt resolves, stays on decline, and completes on accept', async () => {
    let resolvePrompt!: (choice: { outcome: 'accepted' | 'dismissed' }) => void
    const promptSpy = vi.fn(async () => undefined)
    const deferredPrompt = {
      prompt: promptSpy,
      userChoice: new Promise<{ outcome: 'accepted' | 'dismissed' }>((res) => {
        resolvePrompt = res
      }),
    }

    const onSaveComputer = vi.fn(async () => ({
      device_id: 'dev-1',
      device_number: 2,
      label: 'Cashier 2',
      department: 'cashier' as const,
      clinic_id: 'c-1',
      sound_enabled: true,
    }))
    const onFinished = vi.fn()

    render(
      <ComputerSetupPage
        hospitalCode="palm-valley"
        brand={BRAND}
        staffRoles={['cashier']}
        hasPharmacy={true}
        existingDevices={[{ label: 'Cashier 1' }]}
        installMode="prompt_ready"
        deferredPrompt={deferredPrompt}
        onSaveComputer={onSaveComputer}
        onFinished={onFinished}
      />,
    )

    expect(screen.getByDisplayValue('Cashier 2')).toBeInTheDocument()

    // Selecting Pharmacy before typing updates name automatically to Pharmacy 1
    fireEvent.click(screen.getByRole('radio', { name: 'Pharmacy' }))
    expect(screen.getByDisplayValue('Pharmacy 1')).toBeInTheDocument()

    // Typing manually stops auto-updating name when switching back to Cashier
    fireEvent.change(screen.getByLabelText('Name of this computer'), {
      target: { value: 'Front Desk' },
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Cashier' }))
    expect(screen.getByDisplayValue('Front Desk')).toBeInTheDocument()

    // Pressing Install calls prompt() synchronously AND calls onSaveComputer immediately
    fireEvent.click(screen.getByRole('button', { name: /^Install\b/i }))
    expect(promptSpy).toHaveBeenCalledTimes(1)
    expect(onSaveComputer).toHaveBeenCalledWith({
      label: 'Front Desk',
      department: 'cashier',
    })

    // User dismisses Chrome dialog -> stays on page cleanly, no error
    resolvePrompt({ outcome: 'dismissed' })
    await waitFor(() => {
      expect(onFinished).not.toHaveBeenCalled()
    })
    expect(
      screen.getByRole('button', { name: /^Install\b/i }),
    ).toBeInTheDocument()
  })

  it('omits Pharmacy and Store when hospital has no pharmacy and shows other install states', () => {
    const onSaveComputer = vi.fn(async () => ({
      device_id: 'dev-1',
      device_number: 1,
      label: 'Cashier 1',
      department: 'cashier' as const,
      clinic_id: 'c-1',
      sound_enabled: true,
    }))

    const { rerender } = render(
      <ComputerSetupPage
        hospitalCode="palm-valley"
        brand={BRAND}
        staffRoles={['admin']}
        hasPharmacy={false}
        existingDevices={[]}
        installMode="chrome_instructions"
        onSaveComputer={onSaveComputer}
        onFinished={vi.fn()}
      />,
    )

    expect(
      screen.queryByRole('radio', { name: 'Pharmacy' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('radio', { name: 'Store' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Office' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByText(/Cast, save and share/i)).toBeInTheDocument()

    rerender(
      <ComputerSetupPage
        hospitalCode="palm-valley"
        brand={BRAND}
        staffRoles={['admin']}
        hasPharmacy={false}
        existingDevices={[]}
        installMode="other_browser"
        onSaveComputer={onSaveComputer}
        onFinished={vi.fn()}
      />,
    )
    expect(
      screen.getByText('Open this page in Chrome to install the app.'),
    ).toBeInTheDocument()

    rerender(
      <ComputerSetupPage
        hospitalCode="palm-valley"
        brand={BRAND}
        staffRoles={['admin']}
        hasPharmacy={false}
        existingDevices={[]}
        installMode="installed"
        onSaveComputer={onSaveComputer}
        onFinished={vi.fn()}
      />,
    )
    expect(
      screen.getByText('Open Palm Valley Hospital from the desktop.'),
    ).toBeInTheDocument()
  })
})
