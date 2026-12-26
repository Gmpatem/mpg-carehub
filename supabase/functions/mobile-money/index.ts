import {
  authenticateStaffAction,
  corsHeaders,
  createAdminClient,
  jsonResponse,
} from '../_shared/auth.ts'
import { createTestProvider } from './providers/testProvider.ts'

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000
const CHECK_RATE_LIMIT_MS = 3000

type Body =
  | {
      action: 'start'
      id: string
      hospital_code?: string
      visit_id: string
      device_id: string
      method: string
      amount: number
      phone: string
      confirm_replace?: boolean
    }
  | {
      action: 'check'
      hospital_code?: string
      request_id: string
    }
  | {
      action: 'list_test_waiting'
      hospital_code?: string
    }
  | {
      action: 'test_answer'
      hospital_code?: string
      request_id: string
      answer: 'paid' | 'refused' | 'not_enough_money'
    }

function isTestModeEnabled(): boolean {
  return (Deno.env.get('MOBILE_MONEY_TEST') ?? '').trim() === 'on'
}

function maskPhoneNumber(phone: string): string {
  const digits = String(phone ?? '').replace(/[^0-9]/g, '')
  const len = digits.length
  if (len <= 4) return `.. ${digits}`
  if (len >= 9) {
    return `${digits.slice(len - 9, len - 8)} ${digits.slice(len - 8, len - 6)} .. .. ${digits.slice(len - 2)}`
  }
  return `${digits.slice(0, 2)} .. ${digits.slice(len - 2)}`
}

function toPublicPaymentRequest(
  row: Record<string, unknown>,
  fallbackPhone?: string | null,
): Record<string, unknown> {
  const { phone, phone_masked, ...rest } = row
  const masked =
    typeof phone_masked === 'string' && phone_masked.trim().length > 0
      ? phone_masked
      : maskPhoneNumber(
          typeof phone === 'string' ? phone : String(fallbackPhone ?? ''),
        )
  return { ...rest, phone_masked: masked }
}

function hasAnyRole(roles: string[], allowed: string[]): boolean {
  return allowed.some((r) => roles.includes(r))
}

function extractPgErrorCode(err: { message?: string } | null): string {
  const raw = String(err?.message ?? '').trim()
  if (/^[a-z0-9_]+$/.test(raw)) return raw
  return 'request_failed'
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'method_not_allowed' })
  }

  let body: Body
  try {
    body = (await req.json()) as Body
  } catch {
    return jsonResponse(400, { error: 'invalid_json' })
  }

  const admin = createAdminClient()
  const auth = await authenticateStaffAction(req, admin, null)
  if (!auth.ok) {
    return auth.response
  }

  const clinicId = auth.context.clinic.id
  const staffId = auth.context.staff.id
  const roles = auth.context.staff.roles

  const { data: clinicRow, error: clinicErr } = await admin
    .from('clinics')
    .select('id, name, is_sample, payment_request_methods')
    .eq('id', clinicId)
    .single()
  if (clinicErr || !clinicRow) {
    return jsonResponse(404, { error: 'clinic_not_found' })
  }

  const testAllowed = Boolean(clinicRow.is_sample) && isTestModeEnabled()

  if (body.action === 'list_test_waiting') {
    if (!testAllowed) return jsonResponse(404, { error: 'not_found' })
    if (!hasAnyRole(roles, ['cashier', 'admin'])) {
      return jsonResponse(403, { error: 'forbidden' })
    }
    const { data: rows } = await admin
      .from('payment_requests')
      .select('id, visit_id, method, amount, phone, state, asked_at, provider_ref')
      .eq('clinic_id', clinicId)
      .eq('state', 'waiting')
      .eq('provider', 'test')
      .order('asked_at', { ascending: false })
      .limit(20)
    const visitIds = Array.from(new Set((rows ?? []).map((r) => r.visit_id)))
    const { data: visits } =
      visitIds.length > 0
        ? await admin
            .from('visits')
            .select('id, visit_number')
            .in('id', visitIds)
        : { data: [] }
    const vNum = new Map((visits ?? []).map((v) => [v.id, v.visit_number]))
    return jsonResponse(200, {
      hospital_name: clinicRow.name,
      requests: (rows ?? []).map((r) => ({
        id: r.id,
        visit_id: r.visit_id,
        visit_number: vNum.get(r.visit_id) ?? '',
        method: r.method,
        amount: r.amount,
        phone: r.phone,
        asked_at: r.asked_at,
      })),
    })
  }

  if (body.action === 'test_answer') {
    if (!testAllowed) return jsonResponse(404, { error: 'not_found' })
    if (!hasAnyRole(roles, ['cashier', 'admin'])) {
      return jsonResponse(403, { error: 'forbidden' })
    }
    const { data: targetRow } = await admin
      .from('payment_requests')
      .select('id, clinic_id, provider')
      .eq('id', body.request_id)
      .maybeSingle()
    if (!targetRow || targetRow.clinic_id !== clinicId || targetRow.provider !== 'test') {
      return jsonResponse(404, { error: 'request_not_found' })
    }
    const state =
      body.answer === 'paid'
        ? 'paid'
        : body.answer === 'not_enough_money'
          ? 'not_possible'
          : 'refused'
    const reason =
      body.answer === 'not_enough_money' ? 'not_enough_money' : null
    const { data, error } = await admin.rpc('complete_payment_request', {
      p_request_id: body.request_id,
      p_state: state,
      p_reason: reason,
      p_provider_ref: `TEST-${body.request_id.slice(0, 8).toUpperCase()}`,
    })
    if (error) {
      return jsonResponse(400, { error: extractPgErrorCode(error) })
    }
    return jsonResponse(200, { request: data })
  }

  if (body.action === 'check') {
    if (!hasAnyRole(roles, ['cashier', 'admin'])) {
      return jsonResponse(403, { error: 'forbidden' })
    }
    const { data: existing, error: fetchErr } = await admin
      .from('payment_requests')
      .select(
        'id, clinic_id, visit_id, method, amount, phone, state, reason, asked_by, device_id, asked_at, answered_at, last_checked_at, provider, provider_ref, payment_id, seq',
      )
      .eq('id', body.request_id)
      .eq('clinic_id', clinicId)
      .single()
    if (fetchErr || !existing) {
      return jsonResponse(404, { error: 'request_not_found' })
    }

    if (existing.state !== 'waiting') {
      return jsonResponse(200, {
        request: toPublicPaymentRequest(existing, existing.phone),
      })
    }

    // Expire waiting requests after 24 hours.
    if (Date.now() - Date.parse(existing.asked_at) >= TWENTY_FOUR_HOURS_MS) {
      const { data: expired } = await admin.rpc('complete_payment_request', {
        p_request_id: existing.id,
        p_state: 'no_answer',
        p_reason: 'no_answer',
        p_provider_ref: existing.provider_ref,
      })
      return jsonResponse(200, {
        request: toPublicPaymentRequest(
          (expired ?? existing) as Record<string, unknown>,
          existing.phone,
        ),
      })
    }

    // Rate-limit provider polls to at most once every 3 seconds.
    if (
      existing.last_checked_at &&
      Date.now() - Date.parse(existing.last_checked_at) < CHECK_RATE_LIMIT_MS
    ) {
      return jsonResponse(200, {
        request: toPublicPaymentRequest(existing, existing.phone),
      })
    }

    if (existing.provider === 'test' && testAllowed) {
      const provider = createTestProvider(async (requestId) => {
        const { data: row } = await admin
          .from('payment_requests')
          .select('state, amount, reason, provider_ref')
          .eq('id', requestId)
          .eq('clinic_id', clinicId)
          .maybeSingle()
        if (!row) return { state: 'waiting' }
        if (row.state === 'paid') {
          return {
            state: 'paid',
            amount: row.amount,
            providerRef: row.provider_ref ?? undefined,
          }
        }
        if (row.state === 'refused') {
          return { state: 'refused', reason: row.reason ?? undefined }
        }
        if (row.state === 'not_possible') {
          return { state: 'not_possible', reason: row.reason ?? undefined }
        }
        if (row.state === 'no_answer') {
          return { state: 'no_answer', reason: row.reason ?? undefined }
        }
        return { state: 'waiting' }
      })

      const checkRes = await provider.state(existing.id)
      if (checkRes.state === 'paid') {
        if (
          typeof checkRes.amount === 'number' &&
          checkRes.amount !== existing.amount
        ) {
          return jsonResponse(409, { error: 'amount_mismatch' })
        }
        const { data: finalized } = await admin.rpc('complete_payment_request', {
          p_request_id: existing.id,
          p_state: 'paid',
          p_reason: null,
          p_provider_ref: checkRes.providerRef ?? existing.provider_ref,
        })
        return jsonResponse(200, {
          request: toPublicPaymentRequest(
            (finalized ?? existing) as Record<string, unknown>,
            existing.phone,
          ),
        })
      }
      if (
        checkRes.state === 'refused' ||
        checkRes.state === 'not_possible' ||
        checkRes.state === 'no_answer'
      ) {
        const { data: finalized } = await admin.rpc('complete_payment_request', {
          p_request_id: existing.id,
          p_state: checkRes.state,
          p_reason: checkRes.reason ?? null,
          p_provider_ref: checkRes.providerRef ?? existing.provider_ref,
        })
        return jsonResponse(200, {
          request: toPublicPaymentRequest(
            (finalized ?? existing) as Record<string, unknown>,
            existing.phone,
          ),
        })
      }
    }

    const nowIso = new Date().toISOString()
    await admin
      .from('payment_requests')
      .update({ last_checked_at: nowIso })
      .eq('id', existing.id)
      .eq('clinic_id', clinicId)

    return jsonResponse(200, {
      request: toPublicPaymentRequest(
        { ...existing, last_checked_at: nowIso },
        existing.phone,
      ),
    })
  }

  if (!hasAnyRole(roles, ['cashier'])) {
    return jsonResponse(403, { error: 'forbidden' })
  }

  if (body.action === 'start') {
    if (!testAllowed) {
      return jsonResponse(503, { error: 'provider_not_configured' })
    }
    const provider = createTestProvider(async () => ({ state: 'waiting' }))
    const { data: created, error: startErr } = await admin.rpc(
      'start_payment_request',
      {
        p_id: body.id,
        p_clinic_id: clinicId,
        p_staff_id: staffId,
        p_device_id: body.device_id,
        p_visit_id: body.visit_id,
        p_method: body.method,
        p_amount: Math.trunc(body.amount),
        p_phone: String(body.phone ?? '').trim(),
        p_provider: provider.name,
        p_confirm_replace: Boolean(body.confirm_replace),
      },
    )
    if (startErr) {
      return jsonResponse(400, { error: extractPgErrorCode(startErr) })
    }

    const startRes = await provider.start({
      requestId: body.id,
      method: body.method,
      amount: Math.trunc(body.amount),
      phone: String(body.phone ?? '').trim(),
      reference: body.id,
    })

    if (startRes.state === 'not_possible') {
      const { data: finalized } = await admin.rpc('complete_payment_request', {
        p_request_id: body.id,
        p_state: 'not_possible',
        p_reason: startRes.reason ?? 'not_possible',
        p_provider_ref: startRes.providerRef,
      })
      return jsonResponse(200, { request: finalized ?? created })
    }

    await admin
      .from('payment_requests')
      .update({ provider_ref: startRes.providerRef })
      .eq('id', body.id)
      .eq('clinic_id', clinicId)

    return jsonResponse(200, {
      request: {
        ...(created as Record<string, unknown>),
        provider_ref: startRes.providerRef,
      },
    })
  }

  return jsonResponse(400, { error: 'unknown_action' })
})
