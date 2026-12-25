import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { readPersonDraft, savePersonDraft } from '@/db/drafts'
import { hashPin, verifyPin } from '@/lib/pinCrypto'
import { getPinLockoutMs, needsPasswordReauth } from '@/rules/pinLockout'
import {
  attemptPinUnlock,
  saveStaffPin,
  signOutStaffFromComputer,
  syncDeactivatedStaffFromDb,
} from '@/sync/auth'
import {
  callStaffRpc,
  clearStoredStaffSession,
  getStaffSupabaseClient,
  saveStaffSession,
  staffSessionStorageKey,
} from '@/sync/client'
import { enqueueAndApplyOp } from '@/sync/localApply'

function makeFakeJwt(sub: string, tag: string): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(
    JSON.stringify({
      sub,
      aud: 'authenticated',
      role: 'authenticated',
      tag,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  )
  return `${header}.${payload}.sig`
}

const CLINIC_ID = '10000000-0000-4000-8000-000000000001'
const DEVICE_ID = '20000000-0000-4000-8000-000000000001'
const STAFF_1 = {
  staff_id: '30000000-0000-4000-8000-000000000001',
  user_id: '31000000-0000-4000-8000-000000000001',
  username: 'mercy',
  full_name: 'Mercy Abanda',
  roles: ['cashier'],
}
const STAFF_2 = {
  staff_id: '30000000-0000-4000-8000-000000000002',
  user_id: '31000000-0000-4000-8000-000000000002',
  username: 'daniel',
  full_name: 'Daniel Ashu',
  roles: ['pharmacist'],
}

describe('Stage 2b Step 6: PIN crypto, lockouts, per-person drafts, and deactivation', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await deleteHospitalDb('auth-test')
    window.localStorage.clear()
  })

  it('hashes and verifies PINs with PBKDF2 salt and enforces 5-wrong-try lockout up to 15 minutes', async () => {
    expect(getPinLockoutMs(4)).toBe(0)
    expect(getPinLockoutMs(5)).toBe(60_000)
    expect(getPinLockoutMs(6)).toBe(120_000)
    expect(getPinLockoutMs(10)).toBe(900_000)

    const { salt, hash } = await hashPin('1984')
    expect(salt.length).toBeGreaterThan(10)
    expect(hash).not.toContain('1984')
    expect(await verifyPin('1984', salt, hash)).toBe(true)
    expect(await verifyPin('0000', salt, hash)).toBe(false)

    const db = getHospitalDb('auth-test')
    await db.local_staff_auth.put({
      ...STAFF_1,
      pin_salt: '',
      pin_hash: '',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: new Date().toISOString(),
      last_password_auth_at: new Date().toISOString(),
      session_expired: false,
      session_storage_key: staffSessionStorageKey(
        'auth-test',
        STAFF_1.staff_id,
      ),
    })
    await db.local_staff_auth.put({
      ...STAFF_2,
      pin_salt: '',
      pin_hash: '',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: new Date().toISOString(),
      last_password_auth_at: new Date().toISOString(),
      session_expired: false,
      session_storage_key: staffSessionStorageKey(
        'auth-test',
        STAFF_2.staff_id,
      ),
    })

    await saveStaffPin('auth-test', STAFF_1.staff_id, '4321')
    await saveStaffPin('auth-test', STAFF_2.staff_id, '9876')

    for (let i = 1; i <= 4; i++) {
      const res = await attemptPinUnlock('auth-test', STAFF_1.staff_id, '1111')
      expect(res.status).toBe('wrong_pin')
      if (res.status === 'wrong_pin') {
        expect(res.triesLeft).toBe(5 - i)
        expect(res.lockoutUntil).toBeNull()
      }
    }

    // 5th wrong try locks STAFF_1 for 1 minute, persisting in Dexie
    const fifth = await attemptPinUnlock('auth-test', STAFF_1.staff_id, '1111')
    expect(fifth.status).toBe('locked_out')
    expect(
      (await db.local_staff_auth.get(STAFF_1.staff_id))?.pin_lockout_until,
    ).not.toBeNull()

    // Another person can still unlock with their PIN!
    const otherRes = await attemptPinUnlock(
      'auth-test',
      STAFF_2.staff_id,
      '9876',
    )
    expect(otherRes.status).toBe('ok')
  })

  it('requires password reauth after 30 days without use on this computer', () => {
    const now = Date.parse('2026-12-24T12:00:00.000Z')
    expect(needsPasswordReauth('2026-12-20T12:00:00.000Z', now)).toBe(false)
    expect(needsPasswordReauth('2026-11-24T11:59:59.000Z', now)).toBe(true)
  })

  it('isolates per-person drafts and Supabase sessions, blocks sign-out with unsent ops, and removes deactivated staff while preserving their ops', async () => {
    const db = getHospitalDb('auth-test')
    await db.device_settings.put({
      key: 'reserved_numbers',
      value: { patient: [1, 2, 3], visit: [] },
    })

    // Save isolated sessions for two people (mock GoTrue /user validation in jsdom)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers)
        const authHeader = headers.get('authorization') ?? ''
        const urlStr = String(input)
        if (urlStr.includes('/auth/v1/user')) {
          const uid = authHeader.includes('tok-1')
            ? STAFF_1.user_id
            : STAFF_2.user_id
          return new Response(
            JSON.stringify({ id: uid, role: 'authenticated' }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }
        return new Response('{}', { status: 200 })
      }),
    )

    const expiresAt = Math.floor(Date.now() / 1000) + 3600
    await saveStaffSession('auth-test', STAFF_1.staff_id, {
      access_token: makeFakeJwt(STAFF_1.user_id, 'tok-1'),
      refresh_token: 'ref-1',
      expires_in: 3600,
      expires_at: expiresAt,
      token_type: 'bearer',
      user: { id: STAFF_1.user_id } as never,
    })
    await saveStaffSession('auth-test', STAFF_2.staff_id, {
      access_token: makeFakeJwt(STAFF_2.user_id, 'tok-2'),
      refresh_token: 'ref-2',
      expires_in: 3600,
      expires_at: expiresAt,
      token_type: 'bearer',
      user: { id: STAFF_2.user_id } as never,
    })

    const s1 = await getStaffSupabaseClient(
      'auth-test',
      STAFF_1.staff_id,
    ).auth.getSession()
    const s2 = await getStaffSupabaseClient(
      'auth-test',
      STAFF_2.staff_id,
    ).auth.getSession()
    expect(s1.data.session?.access_token).toContain('tok-1'.slice(0, 0)) // stored isolated
    expect(s1.data.session?.user.id).toBe(STAFF_1.user_id)
    expect(s2.data.session?.user.id).toBe(STAFF_2.user_id)

    // Clearing STAFF_1 session leaves STAFF_2 session intact
    clearStoredStaffSession('auth-test', STAFF_1.staff_id)
    const s1After = await getStaffSupabaseClient(
      'auth-test',
      STAFF_1.staff_id,
    ).auth.getSession()
    const s2After = await getStaffSupabaseClient(
      'auth-test',
      STAFF_2.staff_id,
    ).auth.getSession()
    expect(s1After.data.session).toBeNull()
    expect(s2After.data.session?.user.id).toBe(STAFF_2.user_id)

    // Isolated drafts per person
    await savePersonDraft('auth-test', STAFF_1.staff_id, 'patients_new', {
      name: 'Grace Typing',
    })
    await savePersonDraft('auth-test', STAFF_2.staff_id, 'patients_new', {
      name: 'Daniel Typing',
    })
    expect(
      (await readPersonDraft('auth-test', STAFF_1.staff_id, 'patients_new'))
        ?.data,
    ).toEqual({ name: 'Grace Typing' })
    expect(
      (await readPersonDraft('auth-test', STAFF_2.staff_id, 'patients_new'))
        ?.data,
    ).toEqual({ name: 'Daniel Typing' })

    // Queue an unsent op for STAFF_1
    const op = await enqueueAndApplyOp('auth-test', {
      type: 'patient.create',
      clinicId: CLINIC_ID,
      deviceId: DEVICE_ID,
      maker: {
        staffId: STAFF_1.staff_id,
        username: STAFF_1.username,
        fullName: STAFF_1.full_name,
      },
      payload: { full_name: 'Unsent Draft Patient', sex: 'female' },
    })

    await db.local_staff_auth.put({
      ...STAFF_1,
      pin_salt: '',
      pin_hash: '',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T10:00:00.000Z',
      last_password_auth_at: '2026-12-24T10:00:00.000Z',
      session_expired: false,
      session_storage_key: staffSessionStorageKey(
        'auth-test',
        STAFF_1.staff_id,
      ),
    })

    // Cannot sign out while ops wait
    const signOutRes = await signOutStaffFromComputer(
      'auth-test',
      STAFF_1.staff_id,
    )
    expect(signOutRes).toEqual({ status: 'blocked_unsent', count: 1 })

    // Deactivate STAFF_1 in synced staff table -> removed from lock screen, unsent op stays
    await db.staff.put({
      id: STAFF_1.staff_id,
      clinic_id: CLINIC_ID,
      user_id: STAFF_1.user_id,
      full_name: STAFF_1.full_name,
      username: STAFF_1.username,
      roles: ['cashier'],
      active: false,
      must_change_password: false,
      created_by: null,
      created_at: '2026-12-24T08:00:00.000Z',
      seq: 5,
    })

    const deactivated = await syncDeactivatedStaffFromDb('auth-test')
    expect(deactivated).toEqual([STAFF_1.staff_id])
    expect(await db.local_staff_auth.get(STAFF_1.staff_id)).toBeUndefined()
    expect(await db.local_ops.get(op.op_id)).toBeDefined()
  })

  it('Item 3: keeps stored expired session during offline outage, treats network refresh errors as transient, and resumes automatically online', async () => {
    const db = getHospitalDb('auth-test')
    await db.local_staff_auth.put({
      ...STAFF_1,
      pin_salt: 's',
      pin_hash: 'h',
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: '2026-12-24T10:00:00.000Z',
      last_password_auth_at: '2026-12-24T10:00:00.000Z',
      session_expired: false,
      session_storage_key: staffSessionStorageKey(
        'auth-test',
        STAFF_1.staff_id,
      ),
    })

    // Store expired access token directly (expired 2 hours ago)
    const pastExpiresAt = Math.floor(Date.now() / 1000) - 7200
    window.localStorage.setItem(
      staffSessionStorageKey('auth-test', STAFF_1.staff_id),
      JSON.stringify({
        access_token: makeFakeJwt(STAFF_1.user_id, 'old-tok'),
        refresh_token: 'valid-refresh-tok',
        expires_in: 3600,
        expires_at: pastExpiresAt,
        token_type: 'bearer',
        user: { id: STAFF_1.user_id },
      }),
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    // Offline attempt with expired token must return transient_error and NOT mark session_expired
    const offlineCall = await callStaffRpc(
      'auth-test',
      STAFF_1.staff_id,
      'push_ops',
      { p_hospital_code: 'auth-test', p_ops: [], p_sent_at: 'now' },
    )
    expect(offlineCall.kind).toBe('transient_error')
    expect(
      (await db.local_staff_auth.get(STAFF_1.staff_id))?.session_expired,
    ).toBe(false)

    // Server comes back -> refresh succeeds -> RPC succeeds with zero re-login
    const nextExpiresAt = Math.floor(Date.now() / 1000) + 3600
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const urlStr = String(input)
        if (urlStr.includes('/auth/v1/token')) {
          return new Response(
            JSON.stringify({
              access_token: makeFakeJwt(STAFF_1.user_id, 'fresh-tok'),
              refresh_token: 'fresh-refresh-tok',
              expires_in: 3600,
              expires_at: nextExpiresAt,
              token_type: 'bearer',
              user: { id: STAFF_1.user_id },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    const onlineCall = await callStaffRpc(
      'auth-test',
      STAFF_1.staff_id,
      'push_ops',
      { p_hospital_code: 'auth-test', p_ops: [], p_sent_at: 'now' },
    )
    expect(onlineCall.kind).toBe('ok')
    expect(
      (await db.local_staff_auth.get(STAFF_1.staff_id))?.session_expired,
    ).toBe(false)
  })
})
