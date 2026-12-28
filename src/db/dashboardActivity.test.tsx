import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { useDashboardActivity } from '@/db/dashboardActivity'
import { useReportsStaffAndSyncMeta } from '@/db/reports'
import type { DeviceRecord, PaymentRecord, StaffRecord } from '@/db/types'

const code = 'dashboard-query-test'
afterEach(async () => {
  cleanup()
  await deleteHospitalDb(code)
})

describe('Dashboard local queries', () => {
  it('reads the sync engine timestamp instead of claiming downloaded data never synced', async () => {
    await getHospitalDb(code).device_settings.put({
      key: 'sync',
      value: { last_sync_at: '2026-12-27T11:40:00Z' },
    })
    const { result } = renderHook(() =>
      useReportsStaffAndSyncMeta(code, 'clinic'),
    )
    await waitFor(() =>
      expect(result.current?.lastSyncAt).toBe('2026-12-27T11:40:00Z'),
    )
  })
  it('attributes work to the recorded device, also when a cashier uses an office computer', async () => {
    const db = getHospitalDb(code)
    await db.devices.bulkPut([
      {
        id: 'office',
        clinic_id: 'clinic',
        label: 'Office 1',
        department: 'office',
        last_seen: '2026-12-27T11:00:00Z',
      } as DeviceRecord,
      {
        id: 'cash',
        clinic_id: 'clinic',
        label: 'Cashier 1',
        department: 'cashier',
        last_seen: '2026-12-27T11:00:00Z',
      } as DeviceRecord,
    ])
    await db.staff.put({
      id: 'person',
      clinic_id: 'clinic',
      full_name: 'Test Cashier',
    } as StaffRecord)
    await db.payments.bulkPut([
      {
        id: 'recorded',
        clinic_id: 'clinic',
        device_id: 'office',
        created_by: 'person',
        taken_at: '2026-12-27T10:00:00Z',
        kind: 'payment',
      } as PaymentRecord,
      {
        id: 'wrong-clinic',
        clinic_id: 'other',
        device_id: 'cash',
        created_by: 'person',
        taken_at: '2026-12-27T11:00:00Z',
        kind: 'payment',
      } as PaymentRecord,
      {
        id: 'yesterday',
        clinic_id: 'clinic',
        device_id: 'cash',
        created_by: 'person',
        taken_at: '2026-12-26T10:00:00Z',
        kind: 'payment',
      } as PaymentRecord,
    ])
    const { result } = renderHook(() =>
      useDashboardActivity(code, 'clinic', '2026-12-27', 'Africa/Douala'),
    )
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current?.[0]).toMatchObject({
      id: 'recorded',
      computer: 'Office 1',
      staff: 'Test Cashier',
    })
  })
})
