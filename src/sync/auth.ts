import type { Session } from '@supabase/supabase-js'
import { readAppEnvironment, staffLoginEmail } from '@/config/env'
import { normalizeHospitalCode } from '@/config/hospital'
import { countUnsentOpsForStaff } from '@/db/authStore'
import {
  deleteHospitalDb,
  getHospitalDb,
  notifyHospitalDbChanged,
} from '@/db/database'
import type {
  ClinicRecord,
  LocalStaffAuthRecord,
  StaffRecord,
} from '@/db/types'
import { hashPin, verifyPin } from '@/lib/pinCrypto'
import {
  MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
  getPinLockoutMs,
  needsPasswordReauth,
} from '@/rules/pinLockout'
import {
  clearStoredStaffSession,
  createEphemeralSupabaseClient,
  deactivateStaffLocally,
  getStaffSupabaseClient,
  saveStaffSession,
  staffSessionStorageKey,
} from '@/sync/client'

export interface PendingHospitalMismatch {
  existingClinicName: string
  pendingOpsCount: number
  serverClinic: ClinicRecord
  staff: StaffRecord
  session: Session
}

export type PasswordLoginOutcome =
  | {
      status: 'ok'
      staff: StaffRecord
      clinic: ClinicRecord
      hasPin: boolean
    }
  | {
      status: 'must_change_password'
      tempAccessToken: string
      userId: string
      username: string
    }
  | {
      status: 'clinic_mismatch'
      mismatch: PendingHospitalMismatch
    }
  | { status: 'invalid_credentials' }
  | { status: 'deactivated'; adminName: string }
  | { status: 'wrong_hospital' }
  | { status: 'offline' }
  | { status: 'timeout' }

function isNetworkOrTimeoutError(err: unknown): {
  isTimeout: boolean
  isNetwork: boolean
} {
  const name = (err as { name?: string })?.name ?? ''
  const msg =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  const isTimeout = name === 'AbortError' || msg.includes('abort')
  const isNetwork =
    isTimeout ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('load failed')
  return { isTimeout, isNetwork }
}

async function persistAuthenticatedStaffAndClinic(
  hospitalCode: string,
  clinic: ClinicRecord,
  staff: StaffRecord,
  session: Session,
): Promise<{ hasPin: boolean }> {
  const code = normalizeHospitalCode(hospitalCode)
  await saveStaffSession(code, staff.id, session)

  const db = getHospitalDb(code)
  const existingAuth = await db.local_staff_auth.get(staff.id)
  const nowIso = new Date().toISOString()

  await db.transaction(
    'rw',
    [db.clinics, db.staff, db.local_staff_auth],
    async () => {
      await db.clinics.put(clinic)
      await db.staff.put(staff)
      await db.local_staff_auth.put({
        staff_id: staff.id,
        user_id: staff.user_id,
        username: staff.username,
        full_name: staff.full_name,
        roles: [...staff.roles],
        pin_salt: existingAuth?.pin_salt ?? '',
        pin_hash: existingAuth?.pin_hash ?? '',
        failed_pin_attempts: 0,
        pin_lockout_until: null,
        last_unlocked_at: nowIso,
        last_password_auth_at: nowIso,
        session_expired: false,
        session_storage_key: staffSessionStorageKey(code, staff.id),
      })
    },
  )

  notifyHospitalDbChanged(code)
  return { hasPin: Boolean(existingAuth?.pin_hash) }
}

export async function loginWithPassword(
  hospitalCode: string,
  username: string,
  password: string,
): Promise<PasswordLoginOutcome> {
  const code = normalizeHospitalCode(hospitalCode)
  const cleanUser = username.trim().toLowerCase()
  let email: string
  try {
    email = staffLoginEmail(code, cleanUser)
  } catch {
    return { status: 'invalid_credentials' }
  }

  const db = getHospitalDb(code)
  const staffRows = await db.staff.toArray()
  const localAdminName =
    staffRows.find((s) => s.active && s.roles.includes('admin'))?.full_name ??
    ''

  const client = createEphemeralSupabaseClient(20_000)

  let authData: { session: Session | null; user: { id: string } | null }
  try {
    const res = await client.auth.signInWithPassword({ email, password })
    if (res.error) {
      const { isTimeout, isNetwork } = isNetworkOrTimeoutError(res.error)
      if (isTimeout) return { status: 'timeout' }
      if (isNetwork) return { status: 'offline' }
      return { status: 'invalid_credentials' }
    }
    authData = res.data
  } catch (err) {
    const { isTimeout, isNetwork } = isNetworkOrTimeoutError(err)
    if (isTimeout) return { status: 'timeout' }
    if (isNetwork) return { status: 'offline' }
    return { status: 'offline' }
  }

  if (!authData.session || !authData.user) {
    return { status: 'invalid_credentials' }
  }

  const staffRes = await client
    .from('staff')
    .select('*')
    .eq('user_id', authData.user.id)
    .maybeSingle()

  if (staffRes.error) {
    if (staffRes.error.message.includes('password_change_required')) {
      return {
        status: 'must_change_password',
        tempAccessToken: authData.session.access_token,
        userId: authData.user.id,
        username: cleanUser,
      }
    }
    const { isTimeout, isNetwork } = isNetworkOrTimeoutError(staffRes.error)
    if (isTimeout) return { status: 'timeout' }
    if (isNetwork) return { status: 'offline' }
    return { status: 'deactivated', adminName: localAdminName }
  }

  if (!staffRes.data) {
    return { status: 'deactivated', adminName: localAdminName }
  }

  const staff = staffRes.data as StaffRecord
  const clinicRes = await client
    .from('clinics')
    .select('*')
    .eq('code', code)
    .maybeSingle()

  if (clinicRes.error) {
    const { isTimeout, isNetwork } = isNetworkOrTimeoutError(clinicRes.error)
    if (isTimeout) return { status: 'timeout' }
    if (isNetwork) return { status: 'offline' }
    return { status: 'wrong_hospital' }
  }

  if (!clinicRes.data || clinicRes.data.id !== staff.clinic_id) {
    return { status: 'wrong_hospital' }
  }

  const clinic = clinicRes.data as ClinicRecord
  const existingClinic = await db.clinics.toCollection().first()
  if (existingClinic && existingClinic.id !== clinic.id) {
    const pendingOpsCount = await db.local_ops
      .where('status')
      .anyOf(['pending', 'rejected'])
      .count()
    return {
      status: 'clinic_mismatch',
      mismatch: {
        existingClinicName: existingClinic.name,
        pendingOpsCount,
        serverClinic: clinic,
        staff,
        session: authData.session,
      },
    }
  }

  const { hasPin } = await persistAuthenticatedStaffAndClinic(
    code,
    clinic,
    staff,
    authData.session,
  )
  return { status: 'ok', staff, clinic, hasPin }
}

export async function confirmReplaceMismatchHospital(
  hospitalCode: string,
  mismatch: PendingHospitalMismatch,
): Promise<
  { ok: true; hasPin: boolean } | { ok: false; pendingCount: number }
> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const pendingCount = await db.local_ops
    .where('status')
    .anyOf(['pending', 'rejected'])
    .count()
  if (pendingCount > 0) {
    return { ok: false, pendingCount }
  }

  const existingAuth = await db.local_staff_auth.toArray()
  for (const person of existingAuth) {
    clearStoredStaffSession(code, person.staff_id)
  }
  await deleteHospitalDb(code)

  const { hasPin } = await persistAuthenticatedStaffAndClinic(
    code,
    mismatch.serverClinic,
    mismatch.staff,
    mismatch.session,
  )
  return { ok: true, hasPin }
}

export async function submitOwnPasswordChange(params: {
  hospitalCode: string
  username: string
  oldPassword: string
  newPassword: string
  accessToken?: string
  staffId?: string
}): Promise<
  | {
      status: 'ok'
      staff: StaffRecord
      clinic: ClinicRecord
      hasPin: boolean
    }
  | { status: 'error'; message: string; isNetwork?: boolean }
> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const { supabaseUrl } = readAppEnvironment()
  let token = params.accessToken

  if (!token && params.staffId) {
    const client = getStaffSupabaseClient(code, params.staffId)
    const { data } = await client.auth.getSession()
    token = data.session?.access_token
  }

  if (!token) {
    return { status: 'error', message: 'not_authenticated' }
  }

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Hospital-Code': code,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'set_own_password',
        old_password: params.oldPassword,
        new_password: params.newPassword,
      }),
    })
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: string
        message?: string
      }
      return {
        status: 'error',
        message: errBody.error ?? errBody.message ?? 'password_change_failed',
      }
    }
  } catch (err) {
    const { isNetwork } = isNetworkOrTimeoutError(err)
    return {
      status: 'error',
      message: isNetwork ? 'network_error' : 'password_change_failed',
      isNetwork,
    }
  }

  // Quietly re-login immediately with the new password (without storing the password anywhere)
  const relogin = await loginWithPassword(
    code,
    params.username,
    params.newPassword,
  )
  if (relogin.status === 'ok') {
    return relogin
  }
  return {
    status: 'error',
    message: relogin.status,
    isNetwork: relogin.status === 'offline' || relogin.status === 'timeout',
  }
}

export async function saveStaffPin(
  hospitalCode: string,
  staffId: string,
  pin: string,
): Promise<void> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const { salt, hash } = await hashPin(pin)
  await db.local_staff_auth.update(staffId, {
    pin_salt: salt,
    pin_hash: hash,
    failed_pin_attempts: 0,
    pin_lockout_until: null,
    last_unlocked_at: new Date().toISOString(),
  })
  notifyHospitalDbChanged(code)
}

export type PinUnlockOutcome =
  | {
      status: 'ok'
      auth: LocalStaffAuthRecord
      savedRoutePath: string | null
    }
  | { status: 'wrong_pin'; triesLeft: number; lockoutUntil: string | null }
  | { status: 'locked_out'; lockoutUntil: string }
  | { status: 'needs_password_30d' }
  | { status: 'needs_pin_setup' }
  | { status: 'deactivated' }

export async function attemptPinUnlock(
  hospitalCode: string,
  staffId: string,
  pin: string,
  nowMs?: number,
): Promise<PinUnlockOutcome> {
  const checkMs = nowMs ?? Date.now()
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const [authRec, staffRow, routeDraft] = await Promise.all([
    db.local_staff_auth.get(staffId),
    db.staff.get(staffId),
    db.drafts.get(`${staffId}:__route__`).catch(() => undefined),
  ])
  if (!authRec) return { status: 'deactivated' }

  if (staffRow && !staffRow.active) {
    return { status: 'deactivated' }
  }

  if (needsPasswordReauth(authRec.last_unlocked_at, checkMs)) {
    return { status: 'needs_password_30d' }
  }

  if (!authRec.pin_hash || !authRec.pin_salt) {
    return { status: 'needs_pin_setup' }
  }

  if (authRec.pin_lockout_until) {
    const untilMs = Date.parse(authRec.pin_lockout_until)
    if (Number.isFinite(untilMs) && untilMs > checkMs) {
      return { status: 'locked_out', lockoutUntil: authRec.pin_lockout_until }
    }
  }

  const valid = await verifyPin(pin, authRec.pin_salt, authRec.pin_hash)
  const finishMs = nowMs ?? Date.now()
  if (valid) {
    const updated: LocalStaffAuthRecord = {
      ...authRec,
      roles: staffRow ? [...staffRow.roles] : authRec.roles,
      full_name: staffRow ? staffRow.full_name : authRec.full_name,
      failed_pin_attempts: 0,
      pin_lockout_until: null,
      last_unlocked_at: new Date(finishMs).toISOString(),
    }
    await db.local_staff_auth.put(updated)
    notifyHospitalDbChanged(code)
    const savedRoutePath =
      typeof routeDraft?.data?.path === 'string' && routeDraft.data.path
        ? routeDraft.data.path
        : null
    return { status: 'ok', auth: updated, savedRoutePath }
  }

  const nextFailed = authRec.failed_pin_attempts + 1
  const lockMs = getPinLockoutMs(nextFailed)
  const lockoutUntil =
    lockMs > 0 ? new Date(finishMs + lockMs).toISOString() : null
  const triesLeft = Math.max(0, MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - nextFailed)

  await db.local_staff_auth.update(staffId, {
    failed_pin_attempts: nextFailed,
    pin_lockout_until: lockoutUntil,
  })
  notifyHospitalDbChanged(code)

  if (lockoutUntil) {
    return { status: 'locked_out', lockoutUntil }
  }
  return { status: 'wrong_pin', triesLeft, lockoutUntil: null }
}

export async function signOutStaffFromComputer(
  hospitalCode: string,
  staffId: string,
): Promise<{ status: 'ok' } | { status: 'blocked_unsent'; count: number }> {
  const code = normalizeHospitalCode(hospitalCode)
  const unsentCount = await countUnsentOpsForStaff(code, staffId)
  if (unsentCount > 0) {
    return { status: 'blocked_unsent', count: unsentCount }
  }
  const db = getHospitalDb(code)
  await db.transaction('rw', [db.local_staff_auth, db.drafts], async () => {
    await db.local_staff_auth.delete(staffId)
    await db.drafts.where('staff_id').equals(staffId).delete()
  })
  clearStoredStaffSession(code, staffId)
  notifyHospitalDbChanged(code)
  return { status: 'ok' }
}

export async function syncDeactivatedStaffFromDb(
  hospitalCode: string,
): Promise<string[]> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const [staffRows, localAuthRows] = await Promise.all([
    db.staff.toArray(),
    db.local_staff_auth.toArray(),
  ])
  const inactiveIds = new Set(
    staffRows.filter((s) => !s.active).map((s) => s.id),
  )
  const toDeactivate = localAuthRows
    .filter((authRec) => inactiveIds.has(authRec.staff_id))
    .map((authRec) => authRec.staff_id)
  if (toDeactivate.length === 0) return []
  return deactivateStaffLocally(code, toDeactivate)
}
