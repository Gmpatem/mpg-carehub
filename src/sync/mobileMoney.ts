import { normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type { PaymentRequestRecord } from '@/db/types'
import { getStaffSupabaseClient } from '@/sync/client'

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

export async function startMobileMoneyRequest(
  input: MobileMoneyStartInput,
): Promise<
  { ok: true; request: PaymentRequestRecord } | { ok: false; error: string }
> {
  const code = normalizeHospitalCode(input.hospitalCode)
  const client = getStaffSupabaseClient(code, input.staffId)
  const { data, error } = await client.functions.invoke('mobile-money', {
    body: {
      action: 'start',
      id: input.id,
      hospital_code: code,
      visit_id: input.visitId,
      device_id: input.deviceId,
      method: input.method,
      amount: Math.trunc(input.amount),
      phone: input.phone.trim(),
      confirm_replace: Boolean(input.confirmReplace),
    },
  })
  if (error || !data?.request) {
    const msg =
      (data as { error?: string } | null)?.error ??
      error?.message ??
      'request_failed'
    return { ok: false, error: msg }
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
    body: {
      action: 'check',
      hospital_code: code,
      request_id: params.requestId,
    },
  })
  if (error || !data?.request) return null
  const req = data.request as PaymentRequestRecord
  await getHospitalDb(code).payment_requests.put(req)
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
    body: {
      action: 'list_test_waiting',
      hospital_code: code,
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
    body: {
      action: 'test_answer',
      hospital_code: code,
      request_id: params.requestId,
      answer: params.answer,
    },
  })
  if (error || !data?.request) {
    return {
      ok: false,
      error: (data as { error?: string } | null)?.error ?? error?.message,
    }
  }
  await getHospitalDb(code).payment_requests.put(
    data.request as PaymentRequestRecord,
  )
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
