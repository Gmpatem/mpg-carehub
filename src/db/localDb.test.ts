import { afterEach, describe, expect, it, vi } from 'vitest'
import * as modulesModule from '@/app/modules'
import { closeHospitalDb, deleteHospitalDb, getHospitalDb } from '@/db/database'
import { getHospitalRecord, resolveHospitalSettings } from '@/db/hospital'
import { startSyncLeaderLock } from '@/db/locks'
import { requestPersistentStorage } from '@/db/persistence'
import type { ClinicRecord } from '@/db/types'

describe('Stage 2b Step 3: Local Dexie DB, locks, storage persist, and hospital settings', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await deleteHospitalDb('alpha-clinic')
    await deleteHospitalDb('beta-clinic')
  })

  it('keeps separate Dexie databases per hospital with all synced and local tables', async () => {
    const dbA = getHospitalDb('alpha-clinic')
    const dbB = getHospitalDb('beta-clinic')

    expect(dbA.name).toBe('mpg-carehub-alpha-clinic')
    expect(dbB.name).toBe('mpg-carehub-beta-clinic')

    const expectedTables = [
      'clinics',
      'staff',
      'devices',
      'patients',
      'visits',
      'services',
      'products',
      'product_units',
      'product_barcodes',
      'bed_stays',
      'bill_items',
      'cash_closings',
      'payments',
      'batches',
      'stock_documents',
      'dispenses',
      'stock_movements',
      'stock_levels',
      'issues',
      'local_ops',
      'pending_marks',
      'server_shadows',
      'drafts',
      'device_settings',
      'local_staff_auth',
      'local_app_errors',
    ]
    for (const tbl of expectedTables) {
      expect(dbA.tables.some((t) => t.name === tbl)).toBe(true)
    }

    await dbA.patients.put({
      id: '11111111-1111-4111-8111-111111111111',
      clinic_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      patient_number: 'P-0001',
      full_name: 'Alpha Only',
      phone: null,
      sex: 'female',
      birth_date: null,
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      created_at: '2026-12-24T10:00:00.000Z',
      seq: 1,
    })

    expect(await dbA.patients.count()).toBe(1)
    expect(await dbB.patients.count()).toBe(0)
  })

  it('reads hospital modules, name, colour, and settings from clinics table and removes DEFAULT_MODULES', async () => {
    expect('DEFAULT_MODULES' in modulesModule).toBe(false)

    const db = getHospitalDb('alpha-clinic')
    const clinic: ClinicRecord = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      clinic_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      code: 'alpha-clinic',
      name: 'Alpha Medical Centre',
      short_name: 'Alpha',
      is_sample: false,
      logo: null,
      main_colour: 'green',
      phone: '+237 600000000',
      address: 'Douala',
      receipt_footer: 'Thank you',
      paper_width: '80',
      default_language: 'fr',
      unpaid_dispensing: 'warn',
      room_charge_rule: 'per_night',
      expiry_warning_days: 90,
      country: 'CM',
      currency: 'XAF',
      time_zone: 'Africa/Douala',
      payment_methods: ['cash', 'mtn_momo'],
      modules: ['cashier', 'patients', 'reports', 'settings'],
      payment_status: 'active',
      data_version: 1,
      last_seq: 12,
      brand_files_seq: 1,
      brand_files_version: 1,
      next_patient_seq: 100,
      next_visit_seq: 100,
      next_device_number: 2,
      created_by: null,
      created_at: '2026-12-24T08:00:00.000Z',
      seq: 1,
    }
    await db.clinics.put(clinic)

    const loaded = await getHospitalRecord('alpha-clinic')
    expect(loaded?.name).toBe('Alpha Medical Centre')

    const resolved = resolveHospitalSettings(loaded!)
    expect(resolved.name).toBe('Alpha Medical Centre')
    expect(resolved.shortName).toBe('Alpha')
    expect(resolved.colour).toBe('green')
    expect(resolved.currency).toBe('XAF')
    expect(resolved.modules).toEqual({
      cashier: true,
      patients: true,
      pharmacy: false,
      inventory: false,
      reports: true,
      settings: true,
    })

    closeHospitalDb('alpha-clinic')
  })

  it('requests persistent storage via navigator.storage.persist', async () => {
    const persistSpy = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', {
      ...navigator,
      storage: { persist: persistSpy },
    })

    const result = await requestPersistentStorage()
    expect(result).toBe(true)
    expect(persistSpy).toHaveBeenCalledTimes(1)
  })

  it('elects only one sync leader per hospital via navigator.locks and transfers on release', async () => {
    const queue: Array<() => void> = []
    let held = false
    const mockRequest = vi.fn(
      async (
        _name: string,
        _opts: LockOptions,
        cb: (lock: Lock | null) => Promise<void>,
      ) => {
        if (held) {
          await new Promise<void>((resolve) => queue.push(resolve))
        }
        held = true
        try {
          await cb({ name: _name, mode: 'exclusive' } as Lock)
        } finally {
          held = false
          const next = queue.shift()
          next?.()
        }
      },
    )
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: { request: mockRequest },
    })

    const events: string[] = []
    const stop1 = startSyncLeaderLock('alpha-clinic', async (signal) => {
      events.push('leader-1-start')
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          events.push('leader-1-stop')
          resolve()
        })
      })
    })
    await Promise.resolve()
    const stop2 = startSyncLeaderLock('alpha-clinic', async (signal) => {
      events.push('leader-2-start')
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          events.push('leader-2-stop')
          resolve()
        })
      })
    })

    await new Promise((r) => setTimeout(r, 20))
    expect(events).toEqual(['leader-1-start'])

    stop1()
    await new Promise((r) => setTimeout(r, 20))
    expect(events).toEqual([
      'leader-1-start',
      'leader-1-stop',
      'leader-2-start',
    ])

    stop2()
  })
})
