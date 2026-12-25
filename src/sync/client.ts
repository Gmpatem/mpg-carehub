import {
  createClient,
  type Session,
  type SupabaseClient,
} from '@supabase/supabase-js'
import { readAppEnvironment, staffLoginEmail } from '@/config/env'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'

export const DEFAULT_RPC_TIMEOUT_MS = 20_000

function createIsolatedStorage() {
  return {
    getItem(key: string): string | null {
      if (typeof window === 'undefined') return null
      try {
        return window.localStorage.getItem(key)
      } catch {
        return null
      }
    },
    setItem(key: string, value: string): void {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.setItem(key, value)
      } catch {
        // Ignore storage quota errors
      }
    },
    removeItem(key: string): void {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.removeItem(key)
      } catch {
        // Ignore storage errors
      }
    },
  }
}

export function fetchWithTimeout(
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController()
    const outerSignal = init?.signal
    const onOuterAbort = () => controller.abort()
    if (outerSignal) {
      if (outerSignal.aborted) {
        controller.abort()
      } else {
        outerSignal.addEventListener('abort', onOuterAbort, { once: true })
      }
    }
    const timer = globalThis.setTimeout(() => {
      controller.abort()
    }, timeoutMs)
    try {
      return await fetch(input, { ...init, signal: controller.signal })
    } finally {
      globalThis.clearTimeout(timer)
      outerSignal?.removeEventListener('abort', onOuterAbort)
    }
  }
}

export function staffSessionStorageKey(
  hospitalCode: string,
  staffId: string,
): string {
  return `mpg-carehub:auth:${normalizeHospitalCode(hospitalCode)}:${staffId}`
}

const staffClients = new Map<string, SupabaseClient>()

export function readStoredStaffSession(
  hospitalCode: string,
  staffId: string,
): Session | null {
  if (typeof window === 'undefined') return null
  const storageKey = staffSessionStorageKey(hospitalCode, staffId)
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Session> | null
    if (!parsed || typeof parsed.access_token !== 'string') return null
    return parsed as Session
  } catch {
    return null
  }
}

export function getStaffSupabaseClient(
  hospitalCode: string,
  staffId: string,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): SupabaseClient {
  const storageKey = staffSessionStorageKey(hospitalCode, staffId)
  const cacheKey = `${storageKey}:${timeoutMs}`
  const existing = staffClients.get(cacheKey)
  if (existing) return existing

  const { supabaseUrl, supabasePublishableKey } = readAppEnvironment()
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error('Supabase environment is not configured')
  }

  const client = createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      storageKey,
      storage: createIsolatedStorage(),
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: fetchWithTimeout(timeoutMs),
    },
  })
  const stored = readStoredStaffSession(hospitalCode, staffId)
  if (stored?.access_token) {
    void client.realtime.setAuth(stored.access_token)
  }
  staffClients.set(cacheKey, client)
  return client
}

export function createEphemeralSupabaseClient(
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): SupabaseClient {
  const { supabaseUrl, supabasePublishableKey } = readAppEnvironment()
  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error('Supabase environment is not configured')
  }
  return createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: fetchWithTimeout(timeoutMs),
    },
  })
}

export async function saveStaffSession(
  hospitalCode: string,
  staffId: string,
  session: Session,
): Promise<void> {
  const storageKey = staffSessionStorageKey(hospitalCode, staffId)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(session))
    } catch {
      // Ignore storage quota errors
    }
  }
  for (const key of staffClients.keys()) {
    if (key.startsWith(`${storageKey}:`)) {
      staffClients.delete(key)
    }
  }
}

export function clearStoredStaffSession(
  hospitalCode: string,
  staffId: string,
): void {
  const storageKey = staffSessionStorageKey(hospitalCode, staffId)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(storageKey)
      window.localStorage.removeItem(`${storageKey}-user`)
    } catch {
      // Ignore storage errors
    }
  }
  for (const key of staffClients.keys()) {
    if (key.startsWith(`${storageKey}:`)) {
      staffClients.delete(key)
    }
  }
}

export function isStaffInactiveReason(message: string): boolean {
  return message.toLowerCase().includes('staff_inactive')
}

export function isAuthFailureMessage(
  message: string,
  status?: number,
): boolean {
  if (status === 401 || status === 403) return true
  const lower = message.toLowerCase()
  return (
    lower.includes('jwt') ||
    lower.includes('not_authenticated') ||
    lower.includes('staff_inactive') ||
    lower.includes('staff_not_found_for_hospital') ||
    lower.includes('invalid_grant') ||
    lower.includes('refresh_token') ||
    lower.includes('password_change_required') ||
    lower.includes('user from sub claim in jwt does not exist')
  )
}

export type StaffRpcResult<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'auth_ended'; reason: string }
  | { kind: 'transient_error'; reason: string }

export async function ensureFreshStaffSession(
  hospitalCode: string,
  staffId: string,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): Promise<
  | { ok: true; client: SupabaseClient; session: Session }
  | { ok: false; reason: 'auth_ended' | 'transient_error'; message: string }
> {
  const stored = readStoredStaffSession(hospitalCode, staffId)
  if (!stored) {
    return {
      ok: false,
      reason: 'auth_ended',
      message: 'no_session',
    }
  }

  let session = stored
  const expiresAtMs = (session.expires_at ?? 0) * 1000
  if (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000) {
    if (!session.refresh_token) {
      return {
        ok: false,
        reason: 'auth_ended',
        message: 'no_refresh_token',
      }
    }

    const { supabaseUrl, supabasePublishableKey } = readAppEnvironment()
    if (!supabaseUrl || !supabasePublishableKey) {
      return {
        ok: false,
        reason: 'transient_error',
        message: 'missing_supabase_env',
      }
    }

    // Perform a single bounded refresh call instead of GoTrue's multi-retry getSession()
    // so an offline outage or 5xx never triggers a ~30s hang or false session_expired.
    let res: Response
    try {
      const doFetch = fetchWithTimeout(timeoutMs)
      res = await doFetch(
        `${supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
        {
          method: 'POST',
          headers: {
            apikey: supabasePublishableKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ refresh_token: session.refresh_token }),
        },
      )
    } catch (err) {
      return {
        ok: false,
        reason: 'transient_error',
        message: err instanceof Error ? err.message : 'network_error',
      }
    }

    if (!res.ok) {
      let msg = `http_${res.status}`
      try {
        const body = (await res.json()) as {
          error_description?: string
          error?: string
          msg?: string
        }
        msg = body.error_description || body.msg || body.error || msg
      } catch {
        // Ignore parse error
      }
      if (
        res.status === 400 ||
        res.status === 401 ||
        res.status === 403 ||
        isAuthFailureMessage(msg, res.status)
      ) {
        return {
          ok: false,
          reason: 'auth_ended',
          message: msg,
        }
      }
      return {
        ok: false,
        reason: 'transient_error',
        message: msg,
      }
    }

    const refreshedJson = (await res.json()) as Session
    const normalizedSession: Session = {
      ...refreshedJson,
      expires_at:
        refreshedJson.expires_at ??
        Math.floor(Date.now() / 1000) + (refreshedJson.expires_in ?? 3600),
    }
    await saveStaffSession(hospitalCode, staffId, normalizedSession)
    session = normalizedSession
  }

  const client = getStaffSupabaseClient(hospitalCode, staffId, timeoutMs)
  if (session.access_token) {
    await client.realtime.setAuth(session.access_token)
  }
  return { ok: true, client, session }
}

async function markStaffSessionExpired(
  hospitalCode: string,
  staffId: string,
): Promise<void> {
  const db = getHospitalDb(hospitalCode)
  await db.local_staff_auth.update(staffId, { session_expired: true })
  notifyHospitalDbChanged(hospitalCode)
}

export async function deactivateStaffLocally(
  hospitalCode: string,
  staffIds: readonly string[],
): Promise<string[]> {
  if (staffIds.length === 0) return []
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const uniqueIds = Array.from(new Set(staffIds))
  const removed: string[] = []

  await db.transaction('rw', [db.local_staff_auth, db.staff], async () => {
    for (const id of uniqueIds) {
      const existingAuth = await db.local_staff_auth.get(id)
      if (existingAuth) {
        await db.local_staff_auth.delete(id)
        removed.push(id)
      }
      const staffRow = await db.staff.get(id)
      if (staffRow && staffRow.active) {
        await db.staff.update(id, { active: false })
      }
    }
  })

  for (const id of uniqueIds) {
    clearStoredStaffSession(code, id)
  }
  notifyHospitalDbChanged(code)
  return removed
}

export async function callStaffRpc<T>(
  hospitalCode: string,
  staffId: string,
  fnName: string,
  args: Record<string, unknown>,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): Promise<StaffRpcResult<T>> {
  let ensured: Awaited<ReturnType<typeof ensureFreshStaffSession>>
  try {
    ensured = await ensureFreshStaffSession(hospitalCode, staffId)
  } catch (err) {
    return {
      kind: 'transient_error',
      reason: err instanceof Error ? err.message : 'network_error',
    }
  }

  if (!ensured.ok) {
    if (ensured.reason === 'auth_ended') {
      await markStaffSessionExpired(hospitalCode, staffId)
      return { kind: 'auth_ended', reason: ensured.message }
    }
    return { kind: 'transient_error', reason: ensured.message }
  }

  const client = getStaffSupabaseClient(hospitalCode, staffId, timeoutMs)
  try {
    const { data, error, status } = await client.rpc(fnName, args)
    if (error) {
      if (isAuthFailureMessage(error.message ?? '', status)) {
        await markStaffSessionExpired(hospitalCode, staffId)
        return { kind: 'auth_ended', reason: error.message }
      }
      return { kind: 'transient_error', reason: error.message }
    }
    return { kind: 'ok', data: data as T }
  } catch (err) {
    return {
      kind: 'transient_error',
      reason: err instanceof Error ? err.message : 'network_error',
    }
  }
}

export function formatStaffAuthEmail(
  hospitalCode: string,
  username: string,
): string {
  return staffLoginEmail(hospitalCode, username)
}
