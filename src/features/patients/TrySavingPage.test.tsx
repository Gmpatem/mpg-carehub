import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import '@/i18n'
import { getEnabledMenuItems } from '@/app/modules'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { TrySavingPage } from '@/features/patients/TrySavingPage'

const CODE = 'try-test'
const CLINIC_ID = '00000000-0000-4000-8000-000000000099'
const STAFF_CASHIER = '30000000-0000-4000-8000-000000000001'
const STAFF_ADMIN = '30000000-0000-4000-8000-000000000002'
const DEVICE_ID = '10000000-0000-4000-8000-000000000001'

describe('Stage 2b Step 12: Try saving sample-only page and menu gate', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    const db = getHospitalDb(CODE)
    await db.clinics.put({
      id: CLINIC_ID,
      clinic_id: CLINIC_ID,
      code: CODE,
      name: 'Sample Clinic',
      short_name: 'Sample Clinic',
      is_sample: true,
      logo: null,
      main_colour: 'teal',
      phone: null,
      address: null,
      receipt_footer: null,
      paper_width: '80mm',
      default_language: 'en',
      unpaid_dispensing: 'never',
      room_charge_rule: 'midday',
      expiry_warning_days: 90,
      country: 'CM',
      currency: 'XAF',
      time_zone: 'Africa/Douala',
      payment_methods: ['Cash'],
      modules: [
        'cashier',
        'patients',
        'pharmacy',
        'inventory',
        'reports',
        'settings',
      ],
      payment_status: 'trial',
      data_version: 1,
      last_seq: 10,
      brand_files_seq: 10,
      brand_files_version: 1,
      next_patient_seq: 10,
      next_visit_seq: 1,
      next_device_number: 2,
      created_by: null,
      created_at: '2026-12-20T00:00:00.000Z',
      seq: 1,
    })
    await db.staff.bulkPut([
      {
        id: STAFF_CASHIER,
        clinic_id: CLINIC_ID,
        user_id: 'u-1',
        full_name: 'Grace Ndi',
        username: 'cashier1',
        roles: ['cashier'],
        active: true,
        must_change_password: false,
        created_by: null,
        created_at: '2026-12-20T00:00:00.000Z',
        seq: 2,
      },
      {
        id: STAFF_ADMIN,
        clinic_id: CLINIC_ID,
        user_id: 'u-2',
        full_name: 'Helen Mbua',
        username: 'admin',
        roles: ['admin'],
        active: true,
        must_change_password: false,
        created_by: null,
        created_at: '2026-12-20T00:00:00.000Z',
        seq: 3,
      },
    ])
    await db.device_settings.put({
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        clinic_id: CLINIC_ID,
        sound_enabled: true,
      },
    })
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [1, 2, 3, 4], visit: [1, 2] },
    })
  })

  it('includes Try saving in the menu ONLY when is_sample is true, across all roles', () => {
    const mods = {
      cashier: true,
      patients: true,
      pharmacy: true,
      inventory: true,
      reports: true,
      settings: true,
    }
    expect(
      getEnabledMenuItems(mods, ['cashier'], false).some((m) => m.id === 'try'),
    ).toBe(false)
    expect(
      getEnabledMenuItems(mods, ['admin'], false).some((m) => m.id === 'try'),
    ).toBe(false)
    expect(
      getEnabledMenuItems(mods, ['cashier'], true).some((m) => m.id === 'try'),
    ).toBe(true)
    expect(
      getEnabledMenuItems(mods, ['admin'], true).some((m) => m.id === 'try'),
    ).toBe(true)
  })

  it('saves a test patient via standard op engine, shows Waiting status, allows renaming, and keeps the button enabled for Admin', async () => {
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/try`]}>
        <Routes>
          <Route
            path="/h/:code/try"
            element={
              <TrySavingPage
                staffIdOverride={STAFF_ADMIN}
                onTriggerSync={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const input = await screen.findByLabelText('Test patient name')
    fireEvent.change(input, { target: { value: 'Samuel Fon' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save a test patient' }))

    await waitFor(() => {
      expect(screen.getByText('Samuel Fon')).toBeInTheDocument()
    })
    expect(screen.getByText('P-0001')).toBeInTheDocument()
    expect(screen.getByText('Helen Mbua')).toBeInTheDocument()
    expect(screen.getByText('Waiting')).toBeInTheDocument()

    // Rename saved patient via dialog -> patient.update op
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const renameInput = await screen.findByLabelText('New patient name')
    fireEvent.change(renameInput, { target: { value: 'Samuel Fon Renamed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByText('Samuel Fon Renamed')).toBeInTheDocument()
    })
  })

  it('Item 5: locks submit synchronously on first click or Enter so double click and double Enter save only once', async () => {
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/try`]}>
        <Routes>
          <Route
            path="/h/:code/try"
            element={
              <TrySavingPage
                staffIdOverride={STAFF_CASHIER}
                onTriggerSync={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const input = await screen.findByLabelText('Test patient name')
    const btn = screen.getByRole('button', { name: 'Save a test patient' })
    const form = btn.closest('form')!

    // Wait for initial meta/useLiveQuery data to settle cleanly before synchronous double-fire
    await waitFor(() => {
      expect(btn).toBeEnabled()
    })

    // Rapid double click in the same tick
    fireEvent.change(input, { target: { value: 'Double Click Once' } })
    fireEvent.click(btn)
    fireEvent.click(btn)

    await waitFor(() => {
      expect(screen.getByText('Double Click Once')).toBeInTheDocument()
    })

    const db = getHospitalDb(CODE)
    expect(await db.patients.count()).toBe(1)

    // Rapid double Enter / form submit in the same tick
    fireEvent.change(input, { target: { value: 'Double Enter Once' } })
    fireEvent.submit(form)
    fireEvent.submit(form)

    await waitFor(() => {
      expect(screen.getByText('Double Enter Once')).toBeInTheDocument()
    })
    expect(await db.patients.count()).toBe(2)
  })

  it('Item 12: shows a clear EN/FR message when no reserved patient numbers remain offline and preserves typed text', async () => {
    const db = getHospitalDb(CODE)
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [], visit: [1, 2] },
    })

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/try`]}>
        <Routes>
          <Route
            path="/h/:code/try"
            element={
              <TrySavingPage
                staffIdOverride={STAFF_CASHIER}
                onTriggerSync={() => {}}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const input = await screen.findByLabelText('Test patient name')
    fireEvent.change(input, { target: { value: 'Out Of Numbers Patient' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save a test patient' }))

    await waitFor(() => {
      expect(
        screen.getByText(
          'Connect to the internet once to get new patient numbers.',
        ),
      ).toBeInTheDocument()
    })
    expect(input).toHaveValue('Out Of Numbers Patient')
  })
})
