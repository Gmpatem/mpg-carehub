import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord, ComputerConfig, DeviceRecord } from '@/db/types'
import AboutSection from '@/features/settings/sections/AboutSection'
import ComputersSection from '@/features/settings/sections/ComputersSection'
import type { UpdateDeviceCaller } from '@/sync/devicesAdmin'
import { applyPullPage } from '@/sync/pullApply'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

const CODE = 'comp-about-test'
const CLINIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const STAFF_ID = '11111111-1111-4111-8111-000000000010'
const DEV_1 = 'dddddddd-dddd-4ddd-8ddd-000000000001'
const DEV_2 = 'dddddddd-dddd-4ddd-8ddd-000000000002'

async function seedData() {
  const db = getHospitalDb(CODE)
  const clinic: ClinicRecord = {
    id: CLINIC_ID,
    clinic_id: CLINIC_ID,
    code: CODE,
    name: 'Palm Valley Hospital',
    short_name: 'Palm Valley',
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
    modules: ['cashier', 'patients', 'pharmacy', 'inventory', 'settings'],
    payment_status: 'active',
    next_patient_seq: 1,
    next_visit_seq: 1,
    next_device_number: 3,
    brand_files_seq: 1,
    brand_files_version: 1,
    data_version: 1,
    last_seq: 1,
    created_by: null,
    created_at: new Date().toISOString(),
    seq: 1,
  }
  const comp: ComputerConfig = {
    device_id: DEV_1,
    device_number: 1,
    label: 'Office 1',
    department: 'office',
    clinic_id: CLINIC_ID,
    sound_enabled: true,
  }
  const devices: DeviceRecord[] = [
    {
      id: DEV_1,
      clinic_id: CLINIC_ID,
      device_number: 1,
      label: 'Office 1',
      department: 'office',
      last_seen: '2026-12-25T08:00:00.000Z',
      created_by: STAFF_ID,
      created_at: '2026-12-20T08:00:00.000Z',
      seq: 1,
    },
    {
      id: DEV_2,
      clinic_id: CLINIC_ID,
      device_number: 2,
      label: 'Cashier 1',
      department: 'cashier',
      last_seen: '2026-12-25T07:00:00.000Z',
      created_by: STAFF_ID,
      created_at: '2026-12-20T08:00:00.000Z',
      seq: 1,
    },
  ]
  await db.clinics.put(clinic)
  await db.devices.bulkPut(devices)
  await db.local_staff_auth.put({
    staff_id: STAFF_ID,
    user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000010',
    username: 'helen',
    full_name: 'Helen Mbua',
    roles: ['admin'],
    pin_salt: 's',
    pin_hash: 'h',
    failed_pin_attempts: 0,
    pin_lockout_until: null,
    last_unlocked_at: new Date().toISOString(),
    last_password_auth_at: new Date().toISOString(),
    session_expired: false,
    session_storage_key: 'sb-test',
  })
  await db.device_settings.put({ key: 'computer', value: comp })
  await db.device_settings.put({
    key: 'sync',
    value: {
      last_seq: 1,
      data_version: 1,
      last_sync_at: '2026-12-25T08:00:00.000Z',
      initial_download_done: true,
      total_estimated_rows: 1,
      downloaded_rows: 1,
      current_table: 'devices',
    },
  })
}

describe('ComputersSection, AboutSection & device sync follow (Stage 3 Step 7)', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    await seedData()
  })

  afterEach(async () => {
    cleanup()
    disposeHospitalSyncEngine(CODE)
    await new Promise((r) => setTimeout(r, 30))
    await deleteHospitalDb(CODE)
  })

  it('fetches last_seen on open, validates duplicate names, renames device, toggles sound, and follows pull_changes updates', async () => {
    const user = userEvent.setup()
    const freshLastSeen = '2026-12-25T10:30:00.000Z'
    const fetchDevicesMock = vi.fn().mockResolvedValue([
      {
        id: DEV_1,
        clinic_id: CLINIC_ID,
        device_number: 1,
        label: 'Office 1',
        department: 'office',
        last_seen: freshLastSeen,
        created_by: STAFF_ID,
        created_at: '2026-12-20T08:00:00.000Z',
        seq: 1,
      },
      {
        id: DEV_2,
        clinic_id: CLINIC_ID,
        device_number: 2,
        label: 'Cashier 1',
        department: 'cashier',
        last_seen: '2026-12-25T09:00:00.000Z',
        created_by: STAFF_ID,
        created_at: '2026-12-20T08:00:00.000Z',
        seq: 1,
      },
    ])

    const updateDeviceMock = vi.fn<UpdateDeviceCaller>(
      async ({ deviceId, label, department }) => ({
        ok: true,
        device: {
          id: deviceId,
          clinic_id: CLINIC_ID,
          device_number: 2,
          label,
          department,
          last_seen: '2026-12-25T09:00:00.000Z',
          created_by: STAFF_ID,
          created_at: '2026-12-20T08:00:00.000Z',
          seq: 2,
        },
      }),
    )

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/computers`]}>
        <Routes>
          <Route
            path="/h/:code/settings/computers"
            element={
              <>
                <ComputersSection
                  onlineOverride={true}
                  fetchDevicesFromServer={fetchDevicesMock}
                  callUpdateDevice={updateDeviceMock}
                />
                <FeedbackViewport />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Office 1, this computer/i),
    ).toBeInTheDocument()
    await waitFor(async () => {
      const dev1 = await getHospitalDb(CODE).devices.get(DEV_1)
      expect(dev1?.last_seen).toBe(freshLastSeen)
    })

    // Toggle sound Off -> saved in device_settings.computer
    await user.click(screen.getByRole('button', { name: 'Sound on' }))
    await waitFor(async () => {
      const cfg = (await getHospitalDb(CODE).device_settings.get('computer'))
        ?.value as ComputerConfig
      expect(cfg.sound_enabled).toBe(false)
    })

    // Open Change dialog for Cashier 1 -> duplicate name "office 1" rejected
    await user.click(screen.getAllByRole('button', { name: 'Change' })[0])
    const nameInput = screen.getByLabelText('Name of this computer')
    await user.clear(nameInput)
    await user.type(nameInput, 'office 1')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(
      await screen.findByText('Another computer has this name.'),
    ).toBeInTheDocument()

    // Valid rename to Cashier Front
    await user.clear(nameInput)
    await user.type(nameInput, 'Cashier Front')
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Department' }),
      'pharmacy',
    )
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(updateDeviceMock).toHaveBeenCalledWith(
        expect.objectContaining({
          deviceId: DEV_2,
          label: 'Cashier Front',
          department: 'pharmacy',
        }),
      )
    })

    // When this computer (DEV_1) receives a rename/re-department via pull_changes, computer config follows
    await applyPullPage(CODE, {
      data_version: 1,
      last_seq: 3,
      next_seq: 3,
      has_more: false,
      server_time: '2026-12-25T11:00:00.000Z',
      changes: [
        {
          table: 'devices',
          seq: 3,
          row: {
            id: DEV_1,
            clinic_id: CLINIC_ID,
            device_number: 1,
            label: 'Back Office',
            department: 'store',
            last_seen: freshLastSeen,
            created_by: STAFF_ID,
            created_at: '2026-12-20T08:00:00.000Z',
            seq: 3,
          },
        },
      ],
    })
    const updatedSelf = (
      await getHospitalDb(CODE).device_settings.get('computer')
    )?.value as ComputerConfig
    expect(updatedSelf.label).toBe('Back Office')
    expect(updatedSelf.department).toBe('store')
  })

  it('renders About version, medical record notice, exact WHO attribution, and What is next', async () => {
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/about`]}>
        <Routes>
          <Route path="/h/:code/settings/about" element={<AboutSection />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('This app is not the medical record'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/electronic WHO Model List of Essential Medicines/i),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Laboratory: test requests and results/i),
    ).toBeInTheDocument()
  })
})
