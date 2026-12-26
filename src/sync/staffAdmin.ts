import { readAppEnvironment } from '@/config/env'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'
import type { StaffRecord } from '@/db/types'
import { ensureFreshStaffSession, fetchWithTimeout } from '@/sync/client'
import { getHospitalSyncEngine } from '@/sync/receiver'

export type StaffAdminRequestBody =
  | {
      action: 'create'
      full_name: string
      username: string
      password: string
      roles: string[]
      must_change_password?: boolean
      approve_away?: boolean
      request_id?: string
    }
  | {
      action: 'set_name'
      staff_id: string
      full_name: string
    }
  | {
      action: 'set_roles'
      staff_id: string
      roles: string[]
      approve_away?: boolean
      request_id?: string
    }
  | {
      action: 'reset_password'
      staff_id: string
      password: string
      must_change_password?: boolean
    }
  | {
      action: 'deactivate'
      staff_id: string
      approve_away?: boolean
      request_id?: string
    }
  | {
      action: 'activate'
      staff_id: string
      password: string
      approve_away?: boolean
      request_id?: string
    }

export type StaffAdminResult =
  | { ok: true; staff: StaffRecord }
  | {
      ok: false
      kind:
        | 'last_admin'
        | 'username_taken'
        | 'invalid_username'
        | 'simple_roles_only'
        | 'cannot_change_own_roles'
        | 'cannot_reset_office_password'
        | 'director_only_reactivate'
        | 'request_mismatch'
        | 'request_wrong_owner'
        | 'request_already_answered'
        | 'staff_already_active'
        | 'auth_ended'
        | 'offline_or_network'
        | 'error'
    }

export type StaffAdminCaller = (params: {
  hospitalCode: string
  actorStaffId: string
  body: StaffAdminRequestBody
}) => Promise<StaffAdminResult>

export const defaultStaffAdminCaller: StaffAdminCaller = async ({
  hospitalCode,
  actorStaffId,
  body,
}) => {
  const code = normalizeHospitalCode(hospitalCode)
  const { supabaseUrl, supabasePublishableKey } = readAppEnvironment()
  if (!supabaseUrl) {
    return { ok: false, kind: 'offline_or_network' }
  }

  let auth: Awaited<ReturnType<typeof ensureFreshStaffSession>>
  try {
    auth = await ensureFreshStaffSession(code, actorStaffId)
  } catch {
    return { ok: false, kind: 'offline_or_network' }
  }
  if (!auth.ok) {
    return {
      ok: false,
      kind: auth.reason === 'auth_ended' ? 'auth_ended' : 'offline_or_network',
    }
  }

  const doFetch = fetchWithTimeout(20_000)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.session.access_token}`,
    'X-Hospital-Code': code,
    'Content-Type': 'application/json',
  }
  if (supabasePublishableKey) {
    headers.apikey = supabasePublishableKey
  }

  let res: Response
  try {
    res = await doFetch(`${supabaseUrl}/functions/v1/staff-admin`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  } catch {
    return { ok: false, kind: 'offline_or_network' }
  }

  let data: { error?: string; message?: string; staff?: StaffRecord } = {}
  try {
    data = (await res.json()) as {
      error?: string
      message?: string
      staff?: StaffRecord
    }
  } catch {
    // Ignore parse failures
  }

  if (res.ok && data.staff) {
    return { ok: true, staff: data.staff }
  }

  const errCode = data.error ?? ''
  const errMsg = (data.message ?? '').toLowerCase()
  if (
    errMsg.includes('cannot_remove_last_admin') ||
    errCode === 'cannot_remove_last_admin'
  ) {
    return { ok: false, kind: 'last_admin' }
  }
  // Before the check for 'already' below: these codes contain that word too.
  if (errCode === 'request_mismatch') {
    return { ok: false, kind: 'request_mismatch' }
  }
  if (errCode === 'request_wrong_owner') {
    return { ok: false, kind: 'request_wrong_owner' }
  }
  if (errCode === 'request_already_answered') {
    return { ok: false, kind: 'request_already_answered' }
  }
  if (errCode === 'staff_already_active') {
    return { ok: false, kind: 'staff_already_active' }
  }
  if (
    errCode === 'auth_create_failed' ||
    errCode === 'staff_create_failed' ||
    errMsg.includes('already') ||
    errMsg.includes('duplicate')
  ) {
    return { ok: false, kind: 'username_taken' }
  }
  if (errCode === 'invalid_username') {
    return { ok: false, kind: 'invalid_username' }
  }
  if (errCode === 'simple_roles_only') {
    return { ok: false, kind: 'simple_roles_only' }
  }
  if (errCode === 'cannot_change_own_roles') {
    return { ok: false, kind: 'cannot_change_own_roles' }
  }
  if (errCode === 'cannot_reset_office_password') {
    return { ok: false, kind: 'cannot_reset_office_password' }
  }
  if (errCode === 'director_only_reactivate') {
    return { ok: false, kind: 'director_only_reactivate' }
  }
  if (
    res.status === 401 ||
    errCode === 'unauthorized' ||
    errCode === 'staff_inactive'
  ) {
    return { ok: false, kind: 'auth_ended' }
  }
  if (res.status >= 500) {
    return { ok: false, kind: 'offline_or_network' }
  }
  return { ok: false, kind: 'error' }
}

export async function runStaffAdminAction(
  hospitalCode: string,
  actorStaffId: string,
  body: StaffAdminRequestBody,
  caller: StaffAdminCaller = defaultStaffAdminCaller,
): Promise<StaffAdminResult> {
  const code = normalizeHospitalCode(hospitalCode)
  const res = await caller({ hospitalCode: code, actorStaffId, body })
  if (res.ok) {
    const db = getHospitalDb(code)
    await db.staff.put(res.staff)
    notifyHospitalDbChanged(code)
    getHospitalSyncEngine(code).requestSaveSync()
  }
  return res
}
