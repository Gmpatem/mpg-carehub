import { randomUUID } from 'node:crypto'
import {
  createScriptAdminClient,
  generateOneTimePassword,
  parseCliArgs,
  requireScriptConfig,
} from './lib/supabase-script.mjs'

async function main() {
  const args = parseCliArgs()
  const config = requireScriptConfig({ requireAppAndDomain: false })
  const code = (args.code || '').trim().toLowerCase()
  if (!code) {
    console.error('Usage: node scripts/reset-only-admin.mjs --code <code>')
    process.exit(1)
  }

  const adminClient = createScriptAdminClient(config)
  const { data: clinic, error: clinicErr } = await adminClient
    .from('clinics')
    .select('id, code, name')
    .eq('code', code)
    .maybeSingle()

  if (clinicErr || !clinic) {
    throw new Error(`Hospital "${code}" not found`)
  }

  const { data: staffRows, error: staffErr } = await adminClient
    .from('staff')
    .select('id, user_id, username, full_name, roles, active')
    .eq('clinic_id', clinic.id)
    .eq('active', true)

  if (staffErr) throw staffErr

  const activeAdmins = (staffRows ?? []).filter((s) =>
    Array.isArray(s.roles) ? s.roles.includes('admin') : false,
  )

  if (activeAdmins.length === 0) {
    throw new Error(`Hospital "${code}" has no active Admin`)
  }
  if (activeAdmins.length > 1) {
    throw new Error(
      `Hospital "${code}" has ${activeAdmins.length} active Admins; ask another active Admin to reset passwords instead.`,
    )
  }

  const targetAdmin = activeAdmins[0]
  const password = generateOneTimePassword()

  const { error: authErr } = await adminClient.auth.admin.updateUserById(
    targetAdmin.user_id,
    { password },
  )
  if (authErr) throw authErr

  const opId = randomUUID()
  const { data: logData, error: rpcErr } = await adminClient.rpc(
    'mpg_log_admin_password_reset',
    {
      p_clinic_id: clinic.id,
      p_staff_id: targetAdmin.id,
      p_op_id: opId,
    },
  )
  if (rpcErr) throw rpcErr

  console.log(
    `Password reset for only active Admin of ${clinic.name} (${clinic.code}).`,
  )
  console.log(`Activity log op_id: ${logData?.op_id ?? opId}`)
  console.log(`Admin username: ${targetAdmin.username}`)
  console.log(`One-time password (shown once): ${password}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
