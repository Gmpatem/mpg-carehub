import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nextProvider } from 'react-i18next'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import i18n from '@/i18n'
import { ConnectionDialog } from '@/features/sync/ConnectionDialog'
import { enqueueAndApplyOp } from '@/sync/localApply'

const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const DEVICE_ID = '20000000-0000-4000-8000-000000000001'
const DEACTIVATED_STAFF = {
  staffId: '30000000-0000-4000-8000-000000000009',
  userId: '31000000-0000-4000-8000-000000000009',
  username: 'daniel',
  fullName: 'Daniel Fon',
}
const ADMIN_STAFF = {
  staffId: '30000000-0000-4000-8000-000000000001',
  username: 'admin',
  fullName: 'Helen Mbua',
  roles: ['admin'],
}

describe('Item 8: ConnectionDialog lists deactivated person unsent ops under Needs attention', () => {
  afterEach(async () => {
    cleanup()
    vi.restoreAllMocks()
    await deleteHospitalDb('conn-dlg-test')
  })

  it('shows deactivated person unsent change with maker name, record, time, and Set aside for Admin', async () => {
    const db = getHospitalDb('conn-dlg-test')
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [101, 102], visit: [10] },
    })
    await db.staff.put({
      id: DEACTIVATED_STAFF.staffId,
      clinic_id: CLINIC_ID,
      user_id: DEACTIVATED_STAFF.userId,
      full_name: DEACTIVATED_STAFF.fullName,
      username: DEACTIVATED_STAFF.username,
      roles: ['cashier'],
      active: false,
      must_change_password: false,
      created_by: null,
      created_at: '2026-12-24T08:00:00.000Z',
      seq: 5,
    })

    await enqueueAndApplyOp('conn-dlg-test', {
      type: 'patient.create',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: DEACTIVATED_STAFF,
      payload: {
        full_name: 'Orphan Deactivated Patient',
        sex: 'male',
      },
    })

    render(
      <I18nextProvider i18n={i18n}>
        <ConnectionDialog
          open
          onOpenChange={() => {}}
          hospitalCode="conn-dlg-test"
          clinicId={CLINIC_ID}
          deviceId={DEVICE_ID}
          currentStaff={ADMIN_STAFF}
        />
      </I18nextProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Needs attention')).toBeInTheDocument()
    })
    expect(screen.getByText(/Orphan Deactivated Patient/)).toBeInTheDocument()
    expect(
      screen.getByText(/Daniel Fon: This account is deactivated/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Set aside' }),
    ).toBeInTheDocument()
  })
})
