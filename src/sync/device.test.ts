import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { PatientRecord } from '@/db/types'

const mockRpc = vi.fn()
const mockFlushPendingOps = vi.fn()

vi.mock('@/sync/client', () => ({
  getStaffSupabaseClient: () => ({
    rpc: mockRpc,
    from: () => ({
      select: () => ({
        eq: async () => ({ data: [] }),
      }),
    }),
  }),
}))

vi.mock('@/sync/sender', () => ({
  flushPendingOps: (...args: unknown[]) => mockFlushPendingOps(...args),
}))

import { registerComputerAndReserveNumbers } from '@/sync/device'

const CODE = 'dev-kind-test'
const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const STAFF_ID = '30000000-0000-4000-8000-000000000001'
const DEVICE_ID = '20000000-0000-4000-8000-000000000001'

function makePatient(): PatientRecord {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    clinic_id: CLINIC_ID,
    patient_number: 'P-0001',
    full_name: 'Alice Fon',
    phone: null,
    sex: 'female',
    birth_date: null,
    birth_date_is_estimated: false,
    is_unknown_patient: false,
    address: null,
    next_of_kin: null,
    created_by: STAFF_ID,
    created_at: '2026-12-26T08:00:00.000Z',
    seq: 5,
  }
}

describe('PR #11 #7: switching to store_phone wipes clinical data and protects unsent ops', () => {
  beforeEach(async () => {
    mockRpc.mockReset()
    mockFlushPendingOps.mockReset()
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'register_device') {
        return {
          data: {
            id: DEVICE_ID,
            clinic_id: CLINIC_ID,
            device_number: 1,
            label: 'Store Phone 1',
            department: 'store',
            device_kind: 'store_phone',
            created_by: STAFF_ID,
            created_at: '2026-12-26T08:00:00.000Z',
            seq: 10,
          },
          error: null,
        }
      }
      return { data: null, error: null }
    })
    await deleteHospitalDb(CODE)
  })

  afterEach(async () => {
    await deleteHospitalDb(CODE)
  })

  it('wipes local patient/clinical data when setting store_phone even with no prior device_kind', async () => {
    const db = getHospitalDb(CODE)
    await db.patients.put(makePatient())
    await db.device_settings.put({
      key: 'sync',
      value: {
        last_seq: 50,
        initial_download_done: true,
        last_sync_at: '2026-12-26T08:00:00.000Z',
        current_table: null,
        total_estimated_rows: 1,
      },
    })
    // Deliberately leave `computer` unset (no prior device_kind)

    await registerComputerAndReserveNumbers({
      hospitalCode: CODE,
      staffId: STAFF_ID,
      clinicId: CLINIC_ID,
      label: 'Store Phone 1',
      department: 'store',
      deviceKind: 'store_phone',
    })

    expect(await db.patients.count()).toBe(0)
    const syncState = (await db.device_settings.get('sync'))?.value as {
      last_seq: number
      initial_download_done: boolean
    }
    expect(syncState.last_seq).toBe(0)
    expect(syncState.initial_download_done).toBe(false)
    const comp = (await db.device_settings.get('computer'))?.value as {
      device_kind: string
    }
    expect(comp.device_kind).toBe('store_phone')
  })

  it('flushes unsent ops first and refuses switching without calling register_device when unsent ops remain', async () => {
    const db = getHospitalDb(CODE)
    await db.patients.put(makePatient())
    await db.local_ops.put({
      op_id: '55555555-5555-4555-8555-555555555555',
      type: 'patient.update',
      device_id: DEVICE_ID,
      created_at: '2026-12-26T08:05:00.000Z',
      local_seq: 1,
      payload: {
        id: '44444444-4444-4444-8444-444444444444',
        full_name: 'Alice Edited',
      },
      maker_staff_id: STAFF_ID,
      maker_name: 'Staff',
      maker_username: 'staff1',
      status: 'pending',
      seq: null,
      reason: null,
      detail: 'offline',
      depends_on_op_id: null,
      affected_records: [],
      retry_after_pull: false,
      attempts: 1,
      sent_at: null,
    })
    // Simulate offline: flush finishes without clearing the pending op
    mockFlushPendingOps.mockResolvedValue(undefined)

    await expect(
      registerComputerAndReserveNumbers({
        hospitalCode: CODE,
        staffId: STAFF_ID,
        clinicId: CLINIC_ID,
        label: 'Store Phone 1',
        department: 'store',
        deviceKind: 'store_phone',
      }),
    ).rejects.toThrow('unsent_ops_before_store_phone')

    expect(mockFlushPendingOps).toHaveBeenCalledWith(CODE)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(await db.patients.count()).toBe(1)
  })

  it('succeeds and wipes clinical data once flushPendingOps clears all unsent ops', async () => {
    const db = getHospitalDb(CODE)
    await db.patients.put(makePatient())
    await db.local_ops.put({
      op_id: '66666666-6666-4666-8666-666666666666',
      type: 'patient.update',
      device_id: DEVICE_ID,
      created_at: '2026-12-26T08:05:00.000Z',
      local_seq: 1,
      payload: {
        id: '44444444-4444-4444-8444-444444444444',
        full_name: 'Alice Edited',
      },
      maker_staff_id: STAFF_ID,
      maker_name: 'Staff',
      maker_username: 'staff1',
      status: 'pending',
      seq: null,
      reason: null,
      detail: null,
      depends_on_op_id: null,
      affected_records: [],
      retry_after_pull: false,
      attempts: 1,
      sent_at: null,
    })
    mockFlushPendingOps.mockImplementation(async () => {
      await db.local_ops.update('66666666-6666-4666-8666-666666666666', {
        status: 'sent',
      })
    })

    await registerComputerAndReserveNumbers({
      hospitalCode: CODE,
      staffId: STAFF_ID,
      clinicId: CLINIC_ID,
      label: 'Store Phone 1',
      department: 'store',
      deviceKind: 'store_phone',
    })

    expect(mockFlushPendingOps).toHaveBeenCalledWith(CODE)
    expect(mockRpc).toHaveBeenCalledWith(
      'register_device',
      expect.objectContaining({ p_device_kind: 'store_phone' }),
    )
    expect(await db.patients.count()).toBe(0)
  })
})
