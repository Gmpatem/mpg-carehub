import { useState, type ReactNode } from 'react'
import { SettingsSectionProvider } from '@/features/settings/settingsContext'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord, StaffRecord } from '@/db/types'
import StaffSection from '@/features/settings/sections/StaffSection'
import type { StaffAdminCaller } from '@/sync/staffAdmin'

/** The installed Settings shell owns the Add action in the page header. */
function StaffWithHeader(props: React.ComponentProps<typeof StaffSection>) {
  const [action, setHeaderAction] = useState<ReactNode>(null)
  return (
    <SettingsSectionProvider
      value={{
        setHeaderAction,
        registerLeaveGuard: () => {},
        openAbout: () => {},
      }}
    >
      {action}
      <StaffSection {...props} />
    </SettingsSectionProvider>
  )
}

const CODE = 'staff-set-test'
const ADMIN_ID = '11111111-1111-4111-8111-000000000001'
const CASHIER_ID = '11111111-1111-4111-8111-000000000002'
const DEACT_ID = '11111111-1111-4111-8111-000000000003'

async function seedData() {
  const db = getHospitalDb(CODE)
  const clinicId = crypto.randomUUID()
  const clinic: ClinicRecord = {
    id: clinicId,
    clinic_id: clinicId,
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
    next_device_number: 1,
    brand_files_seq: 1,
    brand_files_version: 1,
    data_version: 1,
    last_seq: 1,
    created_by: null,
    created_at: new Date().toISOString(),
    seq: 1,
  }
  const staffRows: StaffRecord[] = [
    {
      id: ADMIN_ID,
      clinic_id: clinicId,
      user_id: crypto.randomUUID(),
      full_name: 'Helen Mbua',
      username: 'helen',
      roles: ['admin', 'viewer'],
      active: true,
      must_change_password: false,
      created_by: null,
      created_at: new Date().toISOString(),
      seq: 1,
    },
    {
      id: CASHIER_ID,
      clinic_id: clinicId,
      user_id: crypto.randomUUID(),
      full_name: 'Daniel Ashu',
      username: 'daniel',
      roles: ['cashier'],
      active: true,
      must_change_password: false,
      created_by: ADMIN_ID,
      created_at: new Date().toISOString(),
      seq: 1,
    },
    {
      id: DEACT_ID,
      clinic_id: clinicId,
      user_id: crypto.randomUUID(),
      full_name: 'Victor Epie',
      username: 'victor',
      roles: ['cashier'],
      active: false,
      must_change_password: false,
      created_by: ADMIN_ID,
      created_at: new Date().toISOString(),
      seq: 1,
    },
  ]
  await db.clinics.put(clinic)
  await db.staff.bulkPut(staffRows)
  await db.local_staff_auth.put({
    staff_id: ADMIN_ID,
    user_id: staffRows[0].user_id,
    username: 'helen',
    full_name: 'Helen Mbua',
    roles: ['admin', 'viewer'],
    pin_salt: 's',
    pin_hash: 'h',
    failed_pin_attempts: 0,
    pin_lockout_until: null,
    last_unlocked_at: new Date().toISOString(),
    last_password_auth_at: new Date().toISOString(),
    session_expired: false,
    session_storage_key: 'sb-test',
  })
}

describe('StaffSection (Stage 3 Step 5)', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    await seedData()
  })

  afterEach(async () => {
    cleanup()
    // Reads of the closed screen end before the database goes away.
    const db = getHospitalDb(CODE)
    await db.transaction('rw', db.tables, async () => undefined)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await deleteHospitalDb(CODE)
  })

  it('shows single-Admin notice, checks deactivated usernames, creates staff with OTP once, and blocks removing last Admin', async () => {
    const user = userEvent.setup()
    const staffAdminMock = vi.fn<StaffAdminCaller>(async ({ body }) => {
      if (body.action === 'create') {
        return {
          ok: true,
          staff: {
            id: crypto.randomUUID(),
            clinic_id: 'c1',
            user_id: crypto.randomUUID(),
            full_name: body.full_name,
            username: body.username,
            roles: body.roles,
            active: true,
            must_change_password: true,
            created_by: ADMIN_ID,
            created_at: new Date().toISOString(),
            seq: 2,
          },
        }
      }
      if (body.action === 'activate') {
        return {
          ok: true,
          staff: {
            ...(await getHospitalDb(CODE).staff.get(DEACT_ID))!,
            active: true,
            must_change_password: true,
            seq: 3,
          },
        }
      }
      return {
        ok: true,
        staff: (await getHospitalDb(CODE).staff.get(ADMIN_ID))!,
      }
    })

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/staff`]}>
        <Routes>
          <Route
            path="/h/:code/settings/staff"
            element={
              <StaffWithHeader
                onlineOverride={true}
                callStaffAdmin={staffAdminMock}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Only 1 Director')).toBeInTheDocument()
    expect(screen.getByText('Victor Epie')).toBeInTheDocument()

    // Open Add staff member dialog
    const addButtons = screen.getAllByRole('button', {
      name: 'Add staff member',
    })
    await user.click(addButtons[0])

    await user.type(screen.getByLabelText('Full name'), 'Victor Kamga')
    // Username follows 'victor' which belongs to deactivated Victor Epie
    expect(
      await screen.findByText(
        /Victor Epie already uses this\. Try victor\.k\./i,
      ),
    ).toBeInTheDocument()

    const usernameInput = screen.getByLabelText('Username')
    await user.clear(usernameInput)
    await user.type(usernameInput, 'victor.k')
    await user.click(screen.getByRole('button', { name: 'Cashier' }))

    await user.click(
      screen.getAllByRole('button', { name: 'Add staff member' }).at(-1)!,
    )

    expect(await screen.findByText('Victor Kamga is added')).toBeInTheDocument()
    expect(
      screen.getByText(/^[a-z]{3,8}-\d{4}-[a-z]{3,8}$/),
    ).toBeInTheDocument()
    expect(staffAdminMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          action: 'create',
          username: 'victor.k',
          roles: ['cashier'],
        }),
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))

    // Last Admin cannot be deactivated -> friendly message in design wording
    const editButtons = screen.getAllByRole('button', { name: 'Edit' })
    await user.click(editButtons[1]) // Helen Mbua (sorted after Daniel Ashu)
    await user.click(screen.getByRole('button', { name: 'Deactivate' }))
    expect(
      await screen.findByText('Helen Mbua is the only Director'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    // Edit on deactivated Victor Epie offers Activate again -> generates OTP and updates staff
    const victorRow = screen.getByText('Victor Epie').closest('tr')!
    await user.click(within(victorRow).getByRole('button', { name: 'Edit' }))
    await user.click(screen.getByRole('button', { name: 'Activate again' }))
    expect(
      await screen.findByText(/New password for Victor Epie/i),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(staffAdminMock).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            action: 'activate',
            staff_id: DEACT_ID,
          }),
        }),
      )
    })
  })

  it('disables staff changes offline and shows No internet notice', async () => {
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/staff`]}>
        <Routes>
          <Route
            path="/h/:code/settings/staff"
            element={<StaffWithHeader onlineOverride={false} />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('No internet')).toBeInTheDocument()
    for (const editBtn of screen.getAllByRole('button', { name: 'Edit' })) {
      expect(editBtn).toBeDisabled()
    }
  })
})
