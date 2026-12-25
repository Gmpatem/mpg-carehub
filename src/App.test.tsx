import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/app/App'
import { isSupportedBrowser } from '@/app/BrowserCheck'
import { getEnabledMenuItems } from '@/app/modules'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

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

  it('PR3-followup 3: locks unlocked App window immediately when local staff row or local_staff_auth becomes deactivated', async () => {
    const code = 'deact-win2'
    const { deleteHospitalDb } = await import('@/db/database')
    const { hashPin } = await import('@/lib/pinCrypto')
    await deleteHospitalDb(code)

    const db = getHospitalDb(code)
    const { salt, hash } = await hashPin('1234')
    const clinicId = '00000000-0000-4000-8000-000000000099'
    const staffId = '30000000-0000-4000-8000-000000000099'
    const adminId = '30000000-0000-4000-8000-000000000098'
    await db.clinics.put({
      id: clinicId,
      clinic_id: clinicId,
      code,
      name: 'Multi Window Clinic',
      short_name: 'Multi Win',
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
      modules: ['cashier', 'patients', 'settings'],
      payment_status: 'active',
      data_version: 1,
      last_seq: 1,
      brand_files_seq: 1,
      brand_files_version: 1,
      next_patient_seq: 1,
      next_visit_seq: 1,
      next_device_number: 1,
      created_by: adminId,
      created_at: '2026-12-24T10:00:00.000Z',
      seq: 1,
    })
    await db.staff.bulkPut([
      {
        id: adminId,
        clinic_id: clinicId,
        user_id: '40000000-0000-4000-8000-000000000098',
        full_name: 'Helen Admin',
        username: 'admin',
        roles: ['admin'],
        active: true,
        must_change_password: false,
        created_by: null,
        created_at: '2026-12-24T10:00:00.000Z',
        seq: 1,
      },
      {
        id: staffId,
        clinic_id: clinicId,
        user_id: '40000000-0000-4000-8000-000000000099',
        full_name: 'Daniel Fon',
        username: 'cashier2',
        roles: ['cashier'],
        active: true,
        must_change_password: false,
        created_by: adminId,
        created_at: '2026-12-24T10:00:00.000Z',
        seq: 1,
      },
    ])
    await db.local_staff_auth.bulkPut([
      {
        staff_id: adminId,
        user_id: '40000000-0000-4000-8000-000000000098',
        username: 'admin',
        full_name: 'Helen Admin',
        roles: ['admin'],
        pin_salt: salt,
        pin_hash: hash,
        failed_pin_attempts: 0,
        pin_lockout_until: null,
        last_unlocked_at: '2026-12-24T09:00:00.000Z',
        last_password_auth_at: '2026-12-24T09:00:00.000Z',
        session_expired: false,
        session_storage_key: 'k-adm',
      },
      {
        staff_id: staffId,
        user_id: '40000000-0000-4000-8000-000000000099',
        username: 'cashier2',
        full_name: 'Daniel Fon',
        roles: ['cashier'],
        pin_salt: salt,
        pin_hash: hash,
        failed_pin_attempts: 0,
        pin_lockout_until: null,
        last_unlocked_at: '2026-12-24T10:00:00.000Z',
        last_password_auth_at: '2026-12-24T10:00:00.000Z',
        session_expired: false,
        session_storage_key: 'k-dan',
      },
    ])
    await db.device_settings.bulkPut([
      {
        key: 'computer',
        value: {
          device_id: '10000000-0000-4000-8000-000000000099',
          device_number: 1,
          label: 'Desk 2',
          department: 'cashier',
          clinic_id: clinicId,
          sound_enabled: true,
        },
      },
      {
        key: 'sync',
        value: {
          last_seq: 1,
          data_version: 1,
          last_sync_at: '2026-12-24T10:00:00.000Z',
          initial_download_done: true,
          total_estimated_rows: 1,
          downloaded_rows: 1,
          current_table: null,
        },
      },
    ])

    const origWebSocket = globalThis.WebSocket
    vi.stubGlobal(
      'WebSocket',
      class {
        readyState = 3
        close() {}
        send() {}
        addEventListener() {}
        removeEventListener() {}
      },
    )
    window.localStorage.setItem(
      `mpg-carehub:brand:${code}`,
      JSON.stringify({
        code,
        name: 'Multi Window Clinic',
        shortName: 'Multi Win',
        colour: 'teal',
      }),
    )
    window.history.pushState({}, '', `/h/${code}/`)
    try {
      render(<App />)

      await screen.findByRole('button', { name: /Daniel Fon/ })
      fireEvent.click(screen.getByRole('button', { name: /Daniel Fon/ }))
      await screen.findByRole('heading', { name: 'Daniel Fon' })
      const pinInput = document.querySelector<HTMLInputElement>(
        '[data-slot="pin-field"] input',
      )!
      expect(pinInput).toBeTruthy()
      fireEvent.change(pinInput, { target: { value: '1234' } })

      await screen.findByRole('heading', { name: 'Cashier' }, { timeout: 3000 })

      // Simulate Window 1 deactivating Daniel in shared local DB without Window 2's SyncEngine callback firing
      await db.staff.update(staffId, { active: false })
      await db.local_staff_auth.delete(staffId)
      notifyHospitalDbChanged(code)

      await waitFor(
        () => {
          expect(
            screen.getByRole('heading', { name: 'Who is working?' }),
          ).toBeInTheDocument()
        },
        { timeout: 3000 },
      )
      expect(screen.queryByRole('heading', { name: 'Cashier' })).toBeNull()
    } finally {
      disposeHospitalSyncEngine(code)
      vi.stubGlobal('WebSocket', origWebSocket)
    }
  })
})
