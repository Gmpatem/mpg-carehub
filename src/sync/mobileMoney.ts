import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type { PaymentRequestRecord } from '@/db/types'
import { getStaffSupabaseClient } from '@/sync/client'
import { getHospitalSyncEngine } from '@/sync/receiver'

export interface MobileMoneyStartInput {
  id: string
  hospitalCode: string
  staffId: string
  deviceId: string
  visitId: string
  method: string
  amount: number
  phone: string
  confirmReplace?: boolean
}

async function extractFunctionErrorCode(
  data: unknown,
  error: unknown,
): Promise<string> {
  if (data && typeof data === 'object' && 'error' in data) {
    const code = String((data as { error?: unknown }).error ?? '').trim()
    if (code) return code
  }
  if (error && typeof error === 'object' && 'context' in error) {
    const ctx = (error as { context?: unknown }).context
    if (ctx && typeof (ctx as Response).clone === 'function') {
      try {
        const json = (await (ctx as Response).clone().json()) as {
          error?: unknown
        }
        const code = String(json?.error ?? '').trim()
        if (code) return code
      } catch {
        // Ignore parse failures and fall through
      }
    }
  }
  if (error && typeof error === 'object' && 'name' in error) {
    const name = String((error as { name?: unknown }).name ?? '')
    if (name === 'FunctionsFetchError' || name === 'FunctionsRelayError') {
      return 'network_error'
    }
  }
  return 'request_failed'
}

export async function waitForVisitOpsSynced(
  hospitalCode: string,
  visitId: string,
  timeoutMs = 15_000,
): Promise<
  { ok: true } | { ok: false; error: 'network_error' | 'sync_rejected' }
> {
  const code = normalizeHospitalCode(hospitalCode)
  const db = getHospitalDb(code)
  const engine = getHospitalSyncEngine(code)

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'network_error' }
  }

  const deadline = Date.now() + timeoutMs
  engine.requestSaveSync()
  while (Date.now() < deadline) {
    const ops = await db.local_ops
      .where('status')
      .anyOf(['pending', 'sending', 'later', 'rejected'])
      .toArray()
    const relevant = ops.filter((o) => {
      const p = o.payload
      return (
        p?.id === visitId ||
        p?.visit_id === visitId ||
        o.affected_records.some((r) => r.id === visitId)
      )
    })
    if (relevant.length === 0) {
      return { ok: true }
    }
    if (relevant.some((o) => o.status === 'rejected')) {
      return { ok: false, error: 'sync_rejected' }
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return { ok: false, error: 'network_error' }
}

export async function startMobileMoneyRequest(
  input: MobileMoneyStartInput,
): Promise<
  { ok: true; request: PaymentRequestRecord } | { ok: false; error: string }
> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const client = getStaffSupabaseClient(code, input.staffId)
  const { data, error } = await client.functions.invoke('mobile-money', {
    headers: { 'X-Hospital-Code': code },
    body: {
      action: 'start',
      id: input.id,
      visit_id: input.visitId,
      device_id: input.deviceId,
      method: input.method,
      amount: Math.trunc(input.amount),
      phone: input.phone.trim(),
      confirm_replace: Boolean(input.confirmReplace),
    },
  })
  if (error || !data?.request) {
    const errCode = await extractFunctionErrorCode(data, error)
    return { ok: false, error: errCode }
  }
  const req = data.request as PaymentRequestRecord
  await getHospitalDb(code).payment_requests.put(req)
  return { ok: true, request: req }
}

export async function checkMobileMoneyRequest(params: {
  hospitalCode: string
  staffId: string
  requestId: string
}): Promise<PaymentRequestRecord | null> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const client = getStaffSupabaseClient(code, params.staffId)
  const { data, error } = await client.functions.invoke('mobile-money', {
    headers: { 'X-Hospital-Code': code },
    body: {
      action: 'check',
      request_id: params.requestId,
    },
  })
  if (error || !data?.request) return null
  const req = data.request as PaymentRequestRecord
  await getHospitalDb(code).payment_requests.put(req)
  if (req.state === 'paid') {
    await getHospitalSyncEngine(code).triggerSyncNow()
  }
  return req
}

export interface TestPhoneWaitingRequest {
  id: string
  visit_id: string
  visit_number: string
  method: string
  amount: number
  phone: string
  asked_at: string
}

export async function listTestPhoneWaitingRequests(params: {
  hospitalCode: string
  staffId: string
}): Promise<{
  hospitalName: string
  requests: TestPhoneWaitingRequest[]
} | null> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const client = getStaffSupabaseClient(code, params.staffId)
  const { data, error } = await client.functions.invoke('mobile-money', {
    headers: { 'X-Hospital-Code': code },
    body: {
      action: 'list_test_waiting',
    },
  })
  if (error || !data) return null
  return {
    hospitalName: String(data.hospital_name ?? ''),
    requests: (data.requests ?? []) as TestPhoneWaitingRequest[],
  }
}

export async function sendTestPhoneAnswer(params: {
  hospitalCode: string
  staffId: string
  requestId: string
  answer: 'paid' | 'refused' | 'not_enough_money'
}): Promise<{ ok: boolean; error?: string }> {
  const code = normalizeHospitalCode(params.hospitalCode)
  const client = getStaffSupabaseClient(code, params.staffId)
  const { data, error } = await client.functions.invoke('mobile-money', {
    headers: { 'X-Hospital-Code': code },
    body: {
      action: 'test_answer',
      request_id: params.requestId,
      answer: params.answer,
    },
  })
  if (error || !data?.request) {
    const errCode = await extractFunctionErrorCode(data, error)
    return { ok: false, error: errCode }
  }
  const req = data.request as PaymentRequestRecord
  await getHospitalDb(code).payment_requests.put(req)
  if (req.state === 'paid') {
    await getHospitalSyncEngine(code).triggerSyncNow()
  }
  return { ok: true }
}

/**
 * Starts a visibility-aware polling loop inside src/sync so screens never own timers.
 */
export function startSyncPollTimer(
  intervalMs: number,
  callback: () => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      callback()
    }
  }, intervalMs)
  return () => {
    window.clearInterval(timer)
  }
}

function nextPollDelayMs(ageMs: number): number {
  if (ageMs < 2 * 60_000) return 5_000
  if (ageMs < 10 * 60_000) return 15_000
  if (ageMs < 60 * 60_000) return 60_000
  return 5 * 60_000
}

/**
 * Adaptive background poller for waiting mobile money requests on any cashier computer.
 * Polls less and less often up to 24 hours; server transitions aged rows to no_answer.
 */
export function startWaitingRequestsPoller(params: {
  hospitalCode: string
  clinicId: string
  staffId: string
}): () => void {
  if (typeof window === 'undefined') return () => {}
  const code = normalizeHospitalCode(params.hospitalCode)
  let stopped = false
  let timerId: number | null = null
  const lastPolledAt = new Map<string, number>()

  const schedule = (delayMs: number) => {
    if (stopped) return
    if (timerId !== null) window.clearTimeout(timerId)
    timerId = window.setTimeout(() => {
      void tick()
    }, delayMs)
  }

  const tick = async () => {
    if (stopped) return
    if (
      document.visibilityState !== 'visible' ||
      (typeof navigator !== 'undefined' && !navigator.onLine)
    ) {
      schedule(15_000)
      return
    }
    try {
      const db = getHospitalDb(code)
      const waiting = await db.payment_requests
        .where('clinic_id')
        .equals(params.clinicId)
        .filter((r) => r.state === 'waiting')
        .toArray()
      if (waiting.length === 0) {
        schedule(10_000)
        return
      }
      const now = Date.now()
      let shortestNext = 60_000
      for (const req of waiting) {
        if (stopped) break
        const ageMs = Math.max(0, now - Date.parse(req.asked_at))
        const interval = nextPollDelayMs(ageMs)
        const prev = lastPolledAt.get(req.id) ?? 0
        const waitLeft = interval - (now - prev)
        if (waitLeft <= 0) {
          lastPolledAt.set(req.id, now)
          await checkMobileMoneyRequest({
            hospitalCode: code,
            staffId: params.staffId,
            requestId: req.id,
          })
          shortestNext = Math.min(shortestNext, interval)
        } else {
          shortestNext = Math.min(shortestNext, waitLeft)
        }
      }
      schedule(Math.max(4_000, shortestNext))
    } catch {
      schedule(15_000)
    }
  }

  schedule(4_000)
  return () => {
    stopped = true
    if (timerId !== null) window.clearTimeout(timerId)
  }
}
