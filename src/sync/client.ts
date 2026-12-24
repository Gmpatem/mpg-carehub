import {
  createClient,
  type Session,
  type SupabaseClient,
} from '@supabase/supabase-js'
import { readAppEnvironment, staffLoginEmail } from '@/config/env'
import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, notifyHospitalDbChanged } from '@/db/database'

export const DEFAULT_RPC_TIMEOUT_MS = 20_000

function createIsolatedStorage(storageKey: string) {
  return {
    getItem(key: string): string | null {
      if (typeof window === 'undefined') return null
      try {
        return window.localStorage.getItem(`${storageKey}:${key}`)
      } catch {
        return null
      }
    },
    setItem(key: string, value: string): void {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.setItem(`${storageKey}:${key}`, value)
      } catch {
        // Ignore storage quota errors
      }
    },
    removeItem(key: string): void {
      if (typeof window === 'undefined') return
      try {
        window.localStorage.removeItem(`${storageKey}:${key}`)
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
      storage: createIsolatedStorage(storageKey),
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: fetchWithTimeout(timeoutMs),
    },
  })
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
  const client = getStaffSupabaseClient(hospitalCode, staffId)
  await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  })
}

export function clearStoredStaffSession(
  hospitalCode: string,
  staffId: string,
): void {
  const storageKey = staffSessionStorageKey(hospitalCode, staffId)
  if (typeof window !== 'undefined') {
    const prefix = `${storageKey}:`
    try {
      const toRemove: string[] = []
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i)
        if (k && k.startsWith(prefix)) {
          toRemove.push(k)
        }
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k)
      }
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
): Promise<
  | { ok: true; client: SupabaseClient; session: Session }
  | { ok: false; reason: 'auth_ended' | 'transient_error'; message: string }
> {
  const client = getStaffSupabaseClient(hospitalCode, staffId)
  const { data: sessData, error: sessErr } = await client.auth.getSession()
  if (sessErr || !sessData.session) {
    return {
      ok: false,
      reason: 'auth_ended',
      message: sessErr?.message ?? 'no_session',
    }
  }

  let session = sessData.session
  const expiresAtMs = (session.expires_at ?? 0) * 1000
  if (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000) {
    const { data: refreshed, error: refreshErr } =
      await client.auth.refreshSession()
    if (refreshErr || !refreshed.session) {
      const msg = refreshErr?.message ?? 'refresh_failed'
      const status = (refreshErr as { status?: number } | null)?.status
      return {
        ok: false,
        reason: isAuthFailureMessage(msg, status)
          ? 'auth_ended'
          : 'transient_error',
        message: msg,
      }
    }
    session = refreshed.session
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
