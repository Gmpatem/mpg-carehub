import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  authenticateStaffAction,
  corsHeaders,
  createAdminClient,
  getSupabasePublicKey,
  jsonResponse,
  requireEnv,
} from '../_shared/auth.ts'

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/
const SIMPLE_ROLES = new Set(['cashier', 'pharmacist', 'storekeeper', 'viewer'])
const OFFICE_ROLES = new Set(['admin', 'accountant', 'treasurer'])

type StaffAdminBody =
  | {
      action: 'set_own_password'
      old_password: string
      new_password: string
    }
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
      action: 'set_roles'
      staff_id: string
      roles: string[]
    }
  | {
      action: 'reset_password'
      staff_id: string
      password: string
      must_change_password?: boolean
    }
  | {
      action: 'set_active' | 'deactivate'
      staff_id: string
      active?: boolean
    }
  | {
      action: 'activate'
      staff_id: string
      password: string
    }
  | {
      action: 'set_name'
      staff_id: string
      full_name: string
    }

function validatePassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must have at least 8 characters.'
  }
  return null
}

async function validateRolesExist(
  adminClient: ReturnType<typeof createAdminClient>,
  roles: unknown,
): Promise<{ ok: true; roles: string[] } | { ok: false; message: string }> {
  if (!Array.isArray(roles) || roles.length === 0) {
    return { ok: false, message: 'At least one role is required.' }
  }
  const cleanRoles = Array.from(
    new Set(
      roles
        .filter((r): r is string => typeof r === 'string')
        .map((r) => r.trim().toLowerCase())
        .filter(Boolean),
    ),
  )
  if (cleanRoles.length === 0) {
    return { ok: false, message: 'At least one valid role is required.' }
  }

  const { data: roleRows, error } = await adminClient
    .from('roles')
    .select('code')
    .in('code', cleanRoles)

  if (error || !roleRows || roleRows.length !== cleanRoles.length) {
    return { ok: false, message: 'One or more roles do not exist.' }
  }
  return { ok: true, roles: cleanRoles }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, {
      error: 'method_not_allowed',
      message: 'Use POST.',
    })
  }

  let adminClient: ReturnType<typeof createAdminClient>
  let staffEmailDomain: string
  let supabaseUrl: string
  try {
    adminClient = createAdminClient()
    supabaseUrl = requireEnv('SUPABASE_URL')
    staffEmailDomain = requireEnv('STAFF_EMAIL_DOMAIN').toLowerCase()
  } catch (err) {
    return jsonResponse(500, {
      error: 'server_misconfigured',
      message: err instanceof Error ? err.message : 'Server configuration error',
    })
  }

  let body: StaffAdminBody
  try {
    body = (await req.json()) as StaffAdminBody
  } catch {
    return jsonResponse(400, {
      error: 'invalid_json',
      message: 'Request body must be valid JSON.',
    })
  }

  if (body.action === 'set_own_password') {
    const selfAuth = await authenticateStaffAction(req, adminClient, null, {
      allowMustChangePassword: true,
    })
    if (!selfAuth.ok) {
      return selfAuth.response
    }
    const { staff: actor, clinic, jwt, userEmail } = selfAuth.context

    if (typeof body.old_password !== 'string' || !body.old_password) {
      return jsonResponse(400, {
        error: 'invalid_old_password',
        message: 'Current password is required.',
      })
    }
    const pwError = validatePassword(body.new_password)
    if (pwError) {
      return jsonResponse(400, { error: 'weak_password', message: pwError })
    }
    if (body.new_password === body.old_password) {
      return jsonResponse(400, {
        error: 'password_must_differ',
        message: 'New password must be different from the old password.',
      })
    }

    const emailToVerify =
      userEmail || `${actor.username}.${clinic.code}@${staffEmailDomain}`
    const verifyClient = createClient(supabaseUrl, getSupabasePublicKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { error: checkErr } = await verifyClient.auth.signInWithPassword({
      email: emailToVerify,
      password: body.old_password,
    })
    if (checkErr) {
      return jsonResponse(400, {
        error: 'invalid_old_password',
        message: 'Current password is incorrect.',
      })
    }

    const { error: updateErr } = await adminClient.auth.admin.updateUserById(
      actor.user_id,
      { password: body.new_password },
    )
    if (updateErr) {
      return jsonResponse(400, {
        error: 'password_update_failed',
        message: updateErr.message,
      })
    }

    // End all other logins for this staff member
    await adminClient.auth.admin.signOut(jwt, 'others')

    const { data: updated, error: rpcErr } = await adminClient.rpc(
      'admin_set_own_password',
      {
        p_clinic_id: clinic.id,
        p_staff_id: actor.id,
      },
    )
    if (rpcErr) {
      return jsonResponse(400, {
        error: 'password_update_failed',
        message: rpcErr.message,
      })
    }

    return jsonResponse(200, { staff: updated })
  }

  let authResult = await authenticateStaffAction(
    req,
    adminClient,
    'staff.manage',
  )
  let isDirectorActor = true
  if (!authResult.ok) {
    // Allow Accountant/Treasurer with staff_request.ask to act on simple roles
    const helperAuth = await authenticateStaffAction(
      req,
      adminClient,
      'staff_request.ask',
    )
    if (!helperAuth.ok) {
      return authResult.response
    }
    authResult = helperAuth
    isDirectorActor = false
  }
  const { staff: actor, clinic } = authResult.context
  if (actor.roles.includes('admin')) {
    isDirectorActor = true
  }

  if (body.action === 'create') {
    const fullName =
      typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const username =
      typeof body.username === 'string'
        ? body.username.trim().toLowerCase()
        : ''
    if (!fullName || fullName.length > 160) {
      return jsonResponse(400, {
        error: 'invalid_full_name',
        message: 'Full name is required.',
      })
    }
    if (!USERNAME_RE.test(username)) {
      return jsonResponse(400, {
        error: 'invalid_username',
        message:
          'Username must be 2 to 40 lowercase letters, digits, dots, underscores or hyphens.',
      })
    }
    const pwError = validatePassword(body.password)
    if (pwError) {
      return jsonResponse(400, { error: 'weak_password', message: pwError })
    }
    const roleCheck = await validateRolesExist(adminClient, body.roles)
    if (!roleCheck.ok) {
      return jsonResponse(400, {
        error: 'invalid_roles',
        message: roleCheck.message,
      })
    }

    if (!isDirectorActor) {
      const hasOfficeRole = roleCheck.roles.some((r) => !SIMPLE_ROLES.has(r))
      if (hasOfficeRole) {
        return jsonResponse(403, {
          error: 'simple_roles_only',
          message:
            'Only Cashier, Pharmacist, Storekeeper and Viewer can be given this way.',
        })
      }
      if (!body.approve_away && !body.request_id) {
        return jsonResponse(403, {
          error: 'forbidden',
          message:
            'Use approve_away or a Director-approved request to add staff.',
        })
      }
      if (body.request_id) {
        const { data: reqRow } = await adminClient
          .from('staff_requests')
          .select('id, clinic_id, status')
          .eq('id', body.request_id)
          .maybeSingle()
        if (
          !reqRow ||
          reqRow.clinic_id !== clinic.id ||
          reqRow.status !== 'approved'
        ) {
          return jsonResponse(400, {
            error: 'request_already_answered',
            message: 'Request is not approved or does not belong to this hospital.',
          })
        }
      }
    }

    const email = `${username}.${clinic.code}@${staffEmailDomain}`
    const { data: createdAuth, error: authErr } =
      await adminClient.auth.admin.createUser({
        email,
        password: body.password,
        email_confirm: true,
        user_metadata: {
          clinic_id: clinic.id,
          username,
        },
      })

    if (authErr || !createdAuth?.user) {
      return jsonResponse(400, {
        error: 'auth_create_failed',
        message: authErr?.message ?? 'Could not create auth user.',
      })
    }

    const { data: createdStaff, error: rpcErr } = await adminClient.rpc(
      'admin_create_staff',
      {
        p_clinic_id: clinic.id,
        p_actor_staff_id: actor.id,
        p_user_id: createdAuth.user.id,
        p_full_name: fullName,
        p_username: username,
        p_roles: roleCheck.roles,
        p_must_change_password: body.must_change_password ?? true,
      },
    )

    if (rpcErr) {
      await adminClient.auth.admin.deleteUser(createdAuth.user.id)
      return jsonResponse(400, {
        error: 'staff_create_failed',
        message: rpcErr.message,
      })
    }

    // Record approved_away request so Director sees Keep / Undo until answered
    if (!isDirectorActor && body.approve_away && createdStaff?.id) {
      const { data: seqRow } = await adminClient
        .from('clinics')
        .select('last_seq')
        .eq('id', clinic.id)
        .single()
      const nextSeq = Number(seqRow?.last_seq ?? 0) + 1
      await adminClient
        .from('clinics')
        .update({ last_seq: nextSeq })
        .eq('id', clinic.id)
      await adminClient.from('staff_requests').insert({
        id: crypto.randomUUID(),
        clinic_id: clinic.id,
        action: 'add',
        target_staff_id: createdStaff.id,
        full_name: fullName,
        username,
        roles: roleCheck.roles,
        status: 'approved_away',
        asked_by: actor.id,
        asked_at: new Date().toISOString(),
        created_by: actor.id,
        created_at: new Date().toISOString(),
        seq: nextSeq,
      })
    }

    return jsonResponse(201, { staff: createdStaff })
  }

  if (
    body.action === 'set_roles' ||
    body.action === 'reset_password' ||
    body.action === 'set_active' ||
    body.action === 'deactivate' ||
    body.action === 'activate' ||
    body.action === 'set_name'
  ) {
    const targetId =
      typeof body.staff_id === 'string' ? body.staff_id.trim() : ''
    if (!targetId) {
      return jsonResponse(400, {
        error: 'invalid_staff_id',
        message: 'staff_id is required.',
      })
    }

    const { data: target, error: targetErr } = await adminClient
      .from('staff')
      .select('id, clinic_id, user_id, roles, active')
      .eq('id', targetId)
      .maybeSingle()

    if (targetErr || !target || target.clinic_id !== clinic.id) {
      return jsonResponse(404, {
        error: 'staff_not_found',
        message: 'Staff account not found in this hospital.',
      })
    }

    const targetRoles: string[] = Array.isArray(target.roles) ? target.roles : []
    const targetIsOffice = targetRoles.some((r) => OFFICE_ROLES.has(r))

    if (!isDirectorActor && targetIsOffice) {
      return jsonResponse(403, {
        error:
          body.action === 'reset_password'
            ? 'cannot_reset_office_password'
            : 'simple_roles_only',
        message:
          'Only the Director can change or reset the password of a Director, Accountant or Treasurer.',
      })
    }

    if (body.action === 'set_roles') {
      const roleCheck = await validateRolesExist(adminClient, body.roles)
      if (!roleCheck.ok) {
        return jsonResponse(400, {
          error: 'invalid_roles',
          message: roleCheck.message,
        })
      }

      if (!isDirectorActor) {
        if (roleCheck.roles.some((r) => !SIMPLE_ROLES.has(r))) {
          return jsonResponse(403, {
            error: 'simple_roles_only',
            message:
              'Only Cashier, Pharmacist, Storekeeper and Viewer can be given this way.',
          })
        }
      }

      // Nobody changes their own roles, except a Director who is the ONLY active office person
      if (actor.id === target.id) {
        const { data: activeOfficeRows } = await adminClient
          .from('staff')
          .select('id, roles')
          .eq('clinic_id', clinic.id)
          .eq('active', true)
          .eq('must_change_password', false)
        const activeOfficeCount = (activeOfficeRows ?? []).filter((s) =>
          Array.isArray(s.roles) &&
          s.roles.some((r: string) => OFFICE_ROLES.has(r)),
        ).length
        if (!isDirectorActor || activeOfficeCount > 1) {
          return jsonResponse(403, {
            error: 'cannot_change_own_roles',
            message: 'You cannot change your own roles.',
          })
        }
      }

      const { data: updated, error: rpcErr } = await adminClient.rpc(
        'admin_set_staff_roles',
        {
          p_clinic_id: clinic.id,
          p_actor_staff_id: actor.id,
          p_staff_id: target.id,
          p_roles: roleCheck.roles,
        },
      )
      if (rpcErr) {
        return jsonResponse(400, {
          error: 'set_roles_failed',
          message: rpcErr.message,
        })
      }
      return jsonResponse(200, { staff: updated })
    }

    if (body.action === 'reset_password') {
      const pwError = validatePassword(body.password)
      if (pwError) {
        return jsonResponse(400, { error: 'weak_password', message: pwError })
      }
      const { error: pwErr } = await adminClient.auth.admin.updateUserById(
        target.user_id,
        { password: body.password },
      )
      if (pwErr) {
        return jsonResponse(400, {
          error: 'reset_password_failed',
          message: pwErr.message,
        })
      }
      const { data: updated, error: rpcErr } = await adminClient.rpc(
        'admin_mark_staff_password_reset',
        {
          p_clinic_id: clinic.id,
          p_actor_staff_id: actor.id,
          p_staff_id: target.id,
          p_must_change_password: body.must_change_password ?? true,
        },
      )
      if (rpcErr) {
        return jsonResponse(400, {
          error: 'reset_password_failed',
          message: rpcErr.message,
        })
      }
      return jsonResponse(200, { staff: updated })
    }

    if (body.action === 'set_name') {
      const fullName =
        typeof body.full_name === 'string' ? body.full_name.trim() : ''
      if (!fullName || fullName.length > 160) {
        return jsonResponse(400, {
          error: 'invalid_full_name',
          message: 'Full name is required.',
        })
      }
      const { data: updated, error: rpcErr } = await adminClient.rpc(
        'admin_set_staff_name',
        {
          p_clinic_id: clinic.id,
          p_actor_staff_id: actor.id,
          p_staff_id: target.id,
          p_full_name: fullName,
        },
      )
      if (rpcErr) {
        return jsonResponse(400, {
          error: 'set_name_failed',
          message: rpcErr.message,
        })
      }
      return jsonResponse(200, { staff: updated })
    }

    if (body.action === 'activate') {
      const pwError = validatePassword(body.password)
      if (pwError) {
        return jsonResponse(400, { error: 'weak_password', message: pwError })
      }
      const { error: pwErr } = await adminClient.auth.admin.updateUserById(
        target.user_id,
        { password: body.password },
      )
      if (pwErr) {
        return jsonResponse(400, {
          error: 'activate_failed',
          message: pwErr.message,
        })
      }
      const { data: updated, error: rpcErr } = await adminClient.rpc(
        'admin_activate_staff',
        {
          p_clinic_id: clinic.id,
          p_actor_staff_id: actor.id,
          p_staff_id: target.id,
          p_must_change_password: true,
        },
      )
      if (rpcErr) {
        // Keep person deactivated cleanly if DB activation failed after auth password update
        await adminClient.auth.admin.updateUserById(target.user_id, {
          password: crypto.randomUUID() + crypto.randomUUID(),
        })
        return jsonResponse(400, {
          error: 'activate_failed',
          message: rpcErr.message,
        })
      }
      return jsonResponse(200, { staff: updated })
    }

    if (body.action === 'set_active' && body.active !== false) {
      return jsonResponse(400, {
        error: 'invalid_action',
        message: 'Use activate to reactivate a staff member.',
      })
    }

    const { data: updated, error: rpcErr } = await adminClient.rpc(
      'admin_set_staff_active',
      {
        p_clinic_id: clinic.id,
        p_actor_staff_id: actor.id,
        p_staff_id: target.id,
        p_active: false,
      },
    )
    if (rpcErr) {
      return jsonResponse(400, {
        error: 'set_active_failed',
        message: rpcErr.message,
      })
    }
    return jsonResponse(200, { staff: updated })
  }

  return jsonResponse(400, {
    error: 'unknown_action',
    message: 'Unsupported staff-admin action.',
  })
})
