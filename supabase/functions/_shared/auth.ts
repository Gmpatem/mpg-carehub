import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-hospital-code',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}

export function requireEnv(name: string): string {
  const val = Deno.env.get(name)?.trim()
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return val
}

export function getSupabaseSecretKey(): string {
  const key =
    Deno.env.get('SUPABASE_SECRET_KEY')?.trim() ||
    Deno.env.get('SB_SECRET_KEY')?.trim() ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim()
  if (!key) {
    throw new Error('Missing SUPABASE_SECRET_KEY in Edge Function environment')
  }
  return key
}

export function getSupabasePublicKey(): string {
  return (
    Deno.env.get('SUPABASE_PUBLISHABLE_KEY')?.trim() ||
    Deno.env.get('SB_PUBLISHABLE_KEY')?.trim() ||
    Deno.env.get('SUPABASE_ANON_KEY')?.trim() ||
    getSupabaseSecretKey()
  )
}

export function createAdminClient(): SupabaseClient {
  return createClient(requireEnv('SUPABASE_URL'), getSupabaseSecretKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

const HOSPITAL_CODE_RE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/

export interface AuthenticatedStaffContext {
  jwt: string
  userEmail: string
  staff: {
    id: string
    clinic_id: string
    user_id: string
    full_name: string
    username: string
    roles: string[]
    active: boolean
    must_change_password: boolean
  }
  clinic: {
    id: string
    code: string
    name: string
    short_name: string
    logo: string | null
    main_colour: string
    last_seq: number
    brand_files_seq: number
    brand_files_version: number
  }
}

export async function authenticateStaffAction(
  req: Request,
  adminClient: SupabaseClient,
  requiredAction: string | null,
  options: { allowMustChangePassword?: boolean } = {},
): Promise<
  { ok: true; context: AuthenticatedStaffContext } | { ok: false; response: Response }
> {
  const rawCode = req.headers.get('x-hospital-code')?.trim().toLowerCase() ?? ''
  if (!rawCode || !HOSPITAL_CODE_RE.test(rawCode)) {
    return {
      ok: false,
      response: jsonResponse(400, {
        error: 'invalid_hospital_code',
        message: 'Missing or invalid X-Hospital-Code header.',
      }),
    }
  }

  const authHeader = req.headers.get('authorization') ?? ''
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  const jwt = match?.[1]?.trim()
  if (!jwt) {
    return {
      ok: false,
      response: jsonResponse(401, {
        error: 'unauthorized',
        message: 'Missing bearer token.',
      }),
    }
  }

  const { data: userData, error: userErr } = await adminClient.auth.getUser(jwt)
  if (userErr || !userData?.user) {
    return {
      ok: false,
      response: jsonResponse(401, {
        error: 'unauthorized',
        message: 'Invalid or expired login.',
      }),
    }
  }

  const { data: staffRow, error: staffErr } = await adminClient
    .from('staff')
    .select(
      'id, clinic_id, user_id, full_name, username, roles, active, must_change_password',
    )
    .eq('user_id', userData.user.id)
    .maybeSingle()

  if (staffErr || !staffRow || !staffRow.active) {
    return {
      ok: false,
      response: jsonResponse(403, {
        error: 'staff_inactive',
        message: 'Account is inactive or not registered.',
      }),
    }
  }

  const { data: clinicRow, error: clinicErr } = await adminClient
    .from('clinics')
    .select(
      'id, code, name, short_name, logo, main_colour, last_seq, brand_files_seq, brand_files_version',
    )
    .eq('id', staffRow.clinic_id)
    .single()

  if (clinicErr || !clinicRow) {
    return {
      ok: false,
      response: jsonResponse(403, {
        error: 'clinic_not_found',
        message: 'Hospital record not found.',
      }),
    }
  }

  if (clinicRow.code !== rawCode) {
    return {
      ok: false,
      response: jsonResponse(403, {
        error: 'hospital_mismatch',
        message: 'Your login belongs to a different hospital.',
      }),
    }
  }

  if (!options.allowMustChangePassword && staffRow.must_change_password) {
    return {
      ok: false,
      response: jsonResponse(403, {
        error: 'password_change_required',
        message: 'You must set your own password before performing this action.',
      }),
    }
  }

  if (requiredAction !== null) {
    const { data: permRows, error: permErr } = await adminClient
      .from('role_permissions')
      .select('action')
      .in('role_code', staffRow.roles)
      .eq('action', requiredAction)

    if (permErr || !permRows || permRows.length === 0) {
      return {
        ok: false,
        response: jsonResponse(403, {
          error: 'forbidden',
          message: 'Your role cannot perform this action.',
        }),
      }
    }
  }

  return {
    ok: true,
    context: {
      jwt,
      userEmail: userData.user.email ?? '',
      staff: staffRow,
      clinic: clinicRow,
    },
  }
}
