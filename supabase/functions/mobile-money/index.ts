import {
  authenticateStaffAction,
  corsHeaders,
  createAdminClient,
  jsonResponse,
} from '../_shared/auth.ts'
import { createTestProvider } from './providers/testProvider.ts'

type Body =
  | {
      action: 'start'
      id: string
      hospital_code: string
      visit_id: string
      device_id: string
      method: string
      amount: number
      phone: string
      confirm_replace?: boolean
    }
  | {
      action: 'check'
      hospital_code: string
      request_id: string
    }
  | {
      action: 'list_test_waiting'
      hospital_code: string
    }
  | {
      action: 'test_answer'
      hospital_code: string
      request_id: string
      answer: 'paid' | 'refused' | 'not_enough_money'
    }

function isTestModeEnabled(): boolean {
  return (Deno.env.get('MOBILE_MONEY_TEST') ?? '').trim() === 'on'
}

function hasAnyRole(roles: string[], allowed: string[]): boolean {
  return allowed.some((r) => roles.includes(r))
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405)
  }

  let body: Body
  try {
    body = (await req.json()) as Body
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400)
  }

  const hospitalCode = String(body.hospital_code ?? '').trim().toLowerCase()
  const auth = await authenticateStaffAction(req, hospitalCode)
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status)
  }

  const admin = createAdminClient()
  const { clinicId, staffId, roles } = auth.ctx

  const { data: clinicRow, error: clinicErr } = await admin
    .from('clinics')
    .select('id, name, is_sample, payment_request_methods')
    .eq('id', clinicId)
    .single()
  if (clinicErr || !clinicRow) {
    return jsonResponse({ error: 'clinic_not_found' }, 404)
  }

  const testAllowed = Boolean(clinicRow.is_sample) && isTestModeEnabled()

  if (body.action === 'list_test_waiting') {
    if (!testAllowed) return jsonResponse({ error: 'not_found' }, 404)
    if (!hasAnyRole(roles, ['cashier', 'admin'])) {
      return jsonResponse({ error: 'forbidden' }, 403)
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
    return jsonResponse({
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
    if (!testAllowed) return jsonResponse({ error: 'not_found' }, 404)
    if (!hasAnyRole(roles, ['cashier', 'admin'])) {
      return jsonResponse({ error: 'forbidden' }, 403)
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
    if (error) return jsonResponse({ error: error.message }, 400)
    return jsonResponse({ request: data })
  }

  if (!hasAnyRole(roles, ['cashier'])) {
    return jsonResponse({ error: 'forbidden' }, 403)
  }

  if (body.action === 'start') {
    if (!testAllowed) {
      return jsonResponse({ error: 'provider_not_configured' }, 503)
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
      return jsonResponse({ error: startErr.message }, 400)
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
      return jsonResponse({ request: finalized ?? created })
    }

    await admin
      .from('payment_requests')
      .update({ provider_ref: startRes.providerRef })
      .eq('id', body.id)
      .eq('clinic_id', clinicId)

    return jsonResponse({
      request: {
        ...(created as Record<string, unknown>),
        provider_ref: startRes.providerRef,
      },
    })
  }

  if (body.action === 'check') {
    const { data: existing, error: fetchErr } = await admin
      .from('payment_requests')
      .select(
        'id, clinic_id, visit_id, method, amount, state, reason, asked_by, device_id, asked_at, answered_at, last_checked_at, provider, provider_ref, payment_id, seq',
      )
      .eq('id', body.request_id)
      .eq('clinic_id', clinicId)
      .single()
    if (fetchErr || !existing) {
      return jsonResponse({ error: 'request_not_found' }, 404)
    }
    if (existing.state !== 'waiting') {
      return jsonResponse({ request: existing })
    }
    // Rate-limit checks to at most once every 3 seconds.
    if (
      existing.last_checked_at &&
      Date.now() - Date.parse(existing.last_checked_at) < 3000
    ) {
      return jsonResponse({ request: existing })
    }
    await admin
      .from('payment_requests')
      .update({ last_checked_at: new Date().toISOString() })
      .eq('id', existing.id)
      .eq('clinic_id', clinicId)
    return jsonResponse({ request: existing })
  }

  return jsonResponse({ error: 'unknown_action' }, 400)
})
