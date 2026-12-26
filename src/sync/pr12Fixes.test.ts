import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { getHospitalDb } from '@/db/database'
import { applyPullPage } from '@/sync/pullApply'
import { attemptPinUnlock } from '@/sync/auth'
import { hashPin } from '@/lib/pinCrypto'

describe('PR #12 fixes (#6 PIN lockout, #18 unknown table)', () => {
  it('#18 keeps known rows, does not advance last_seq, and flags unknownTableSeen when pull contains unknown table', async () => {
    const code = `unk-${Date.now().toString(36)}`
    const db = getHospitalDb(code)
    await db.device_settings.put({
      key: 'sync',
      value: {
        last_seq: 10,
        data_version: 1,
        last_sync_at: null,
        initial_download_done: true,
        total_estimated_rows: 10,
        downloaded_rows: 10,
        current_table: 'services',
      },
    })

    const outcome = await applyPullPage(code, {
      data_version: 1,
      last_seq: 12,
      next_seq: 12,
      has_more: false,
      server_time: new Date().toISOString(),
      changes: [
        {
          table: 'services',
          seq: 11,
          row: {
            id: 'svc-1',
            clinic_id: 'c1',
            name: 'Consult',
            category: 'consultation',
            price: 1500,
            active: true,
            created_by: null,
            created_at: new Date().toISOString(),
            seq: 11,
          },
        },
        {
          // Cast simulates a newer server sending a table this client build does not know yet
          table: 'future_table_v99' as 'services',
          seq: 12,
          row: { id: 'f-1', clinic_id: 'c1', seq: 12 },
        },
      ],
    })

    expect(outcome.unknownTableSeen).toBe(true)
    expect(outcome.appliedCount).toBe(1)
    const savedSvc = await db.services.get('svc-1')
    expect(savedSvc?.name).toBe('Consult')
    const syncMeta = await db.device_settings.get('sync')
    expect((syncMeta!.value as { last_seq: number }).last_seq).toBe(10)
    await db.delete()
  })

  it('#6 locks out after 5 wrong PIN attempts via shared attemptPinUnlock', async () => {
    const code = `pin-${Date.now().toString(36)}`
    const db = getHospitalDb(code)
    const { salt, hash } = await hashPin('4321')
    await db.local_staff_auth.put({
      staff_id: 's-1',
      user_id: 'u-1',
      username: 'acc1',
      full_name: 'Paul Mba',
      roles: ['accountant'],
      pin_hash: hash,
      pin_salt: salt,
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: new Date().toISOString(),
      last_password_auth_at: new Date().toISOString(),
      session_storage_key: 'sb-test-s1',
      session_expired: false,
    })

    for (let i = 1; i <= 4; i++) {
      const res = await attemptPinUnlock(code, 's-1', '0000')
      expect(res.status).toBe('wrong_pin')
      if (res.status === 'wrong_pin') {
        expect(res.triesLeft).toBe(5 - i)
      }
    }
    const locked = await attemptPinUnlock(code, 's-1', '0000')
    expect(locked.status).toBe('locked_out')

    // Even the right PIN is blocked during lockout
    const blockedRight = await attemptPinUnlock(code, 's-1', '4321')
    expect(blockedRight.status).toBe('locked_out')
    await db.delete()
  })
})
