import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import '@/i18n'
import { App } from '@/app/App'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord, LocalStaffAuthRecord } from '@/db/types'
import { SettingsPage } from '@/features/settings/SettingsPage'

const CODE_PHARM = 'set-frame-pharm'
const CODE_NOPHARM = 'set-frame-nopharm'

function seedClinic(code: string, modules: string[]) {
  const db = getHospitalDb(code)
  const id = crypto.randomUUID()
  const clinic: ClinicRecord = {
    id,
    clinic_id: id,
    code,
    name: 'Test Settings Hospital',
    short_name: 'Settings Hosp',
    is_sample: false,
    logo: null,
    main_colour: 'teal',
    phone: null,
    address: null,
    receipt_footer: null,
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash'],
    modules,
    payment_status: 'active',
    next_patient_seq: 1,
    next_visit_seq: 1,
    next_device_number: 1,
    brand_files_seq: 0,
    brand_files_version: 0,
    data_version: 1,
    last_seq: 1,
    created_by: null,
    created_at: new Date().toISOString(),
    seq: 1,
  }
  return db.clinics.put(clinic)
}

describe('SettingsPage frame and routing (Stage 3 Step 3)', () => {
  beforeEach(async () => {
    window.localStorage.setItem(
      `mpg-carehub:brand:${CODE_PHARM}`,
      JSON.stringify({
        code: CODE_PHARM,
        name: 'Test Settings Hospital',
        shortName: 'Settings Hosp',
        colour: 'teal',
      }),
    )
    await deleteHospitalDb(CODE_PHARM)
    await deleteHospitalDb(CODE_NOPHARM)
    await seedClinic(CODE_PHARM, [
      'cashier',
      'patients',
      'pharmacy',
      'inventory',
      'reports',
      'settings',
    ])
    await seedClinic(CODE_NOPHARM, [
      'cashier',
      'patients',
      'reports',
      'settings',
    ])
  })

  afterEach(async () => {
    cleanup()
    window.localStorage.removeItem(`mpg-carehub:brand:${CODE_PHARM}`)
    await deleteHospitalDb(CODE_PHARM)
    await deleteHospitalDb(CODE_NOPHARM)
  })

  it('redirects /settings to /settings/hospital and navigates between section URLs', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[`/h/${CODE_PHARM}/settings`]}>
        <Routes>
          <Route path="/h/:code/settings/*" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Hospital' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
    })
    expect(
      await screen.findByRole('radio', { name: 'Drugs' }),
    ).toBeInTheDocument()
    for (const label of [
      'Hospital',
      'Staff',
      'Services',
      'Drugs',
      'Prices and stock',
      'Computers',
      'About',
    ]) {
      expect(screen.getByRole('radio', { name: label })).toBeInTheDocument()
    }

    await user.click(screen.getByRole('radio', { name: 'Staff' }))
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Staff' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
    })
  })

  it('omits Drugs and Prices and stock when pharmacy is off and redirects direct visits', async () => {
    render(
      <MemoryRouter initialEntries={[`/h/${CODE_NOPHARM}/settings/drugs`]}>
        <Routes>
          <Route path="/h/:code/settings/*" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Hospital' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
    })
    expect(screen.queryByRole('radio', { name: 'Drugs' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Prices and stock' })).toBeNull()
  })

  it('only allows Admin to access Settings routes', async () => {
    const cashierStaff: LocalStaffAuthRecord = {
      staff_id: crypto.randomUUID(),
      user_id: crypto.randomUUID(),
      username: 'cashier1',
      full_name: 'Grace Ndi',
      roles: ['cashier'],
      pin_hash: 'x',
      pin_salt: 'y',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: new Date().toISOString(),
      last_password_auth_at: new Date().toISOString(),
      session_expired: false,
      session_storage_key: 'sb-test',
    }

    window.history.replaceState({}, '', `/h/${CODE_PHARM}/settings/staff`)
    render(
      <App
        modules={{
          cashier: true,
          patients: true,
          pharmacy: true,
          inventory: true,
          reports: true,
          settings: true,
        }}
        initialUnlockedStaff={cashierStaff}
      />,
    )

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/h/${CODE_PHARM}/cashier`)
    })
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()

    cleanup()

    const adminStaff: LocalStaffAuthRecord = {
      ...cashierStaff,
      staff_id: crypto.randomUUID(),
      username: 'admin',
      full_name: 'Helen Mbua',
      roles: ['admin'],
    }
    window.history.replaceState({}, '', `/h/${CODE_PHARM}/settings/staff`)
    render(
      <App
        modules={{
          cashier: true,
          patients: true,
          pharmacy: true,
          inventory: true,
          reports: true,
          settings: true,
        }}
        initialUnlockedStaff={adminStaff}
      />,
    )

    expect(await screen.findByRole('radio', { name: 'Staff' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(window.location.pathname).toBe(`/h/${CODE_PHARM}/settings/staff`)
  })
})
