import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import {
  createScriptAdminClient,
  createScriptPublishableClient,
  generateBrandIconsWithChromium,
  generateOneTimePassword,
  parseCliArgs,
  publishBrandFilesAsAdmin,
  requireScriptConfig,
} from './lib/supabase-script.mjs'

async function resolveShortName(name, providedShortName) {
  if (typeof providedShortName === 'string' && providedShortName.trim()) {
    const trimmed = providedShortName.trim()
    if (trimmed.length > 30) {
      throw new Error(
        `--short-name must be at most 30 characters (got ${trimmed.length}).`,
      )
    }
    return trimmed
  }

  if (name.length <= 30) {
    return name
  }

  if (!stdin.isTTY) {
    throw new Error(
      `Hospital name exceeds 30 characters (${name.length}); pass --short-name (at most 30 characters).`,
    )
  }

  const rl = createInterface({ input: stdin, output: stdout })
  try {
    while (true) {
      const answer = (
        await rl.question(
          `Hospital name is ${name.length} characters. Enter short name (1-30 chars): `,
        )
      ).trim()
      if (answer.length >= 1 && answer.length <= 30) {
        return answer
      }
      console.error('Short name must be between 1 and 30 characters.')
    }
  } finally {
    rl.close()
  }
}

async function main() {
  const args = parseCliArgs()
  const config = requireScriptConfig({ requireAppAndDomain: true })

  const code = (args.code || '').trim().toLowerCase()
  const name = (args.name || '').trim()
  const colour = (args.colour || 'teal').trim().toLowerCase()
  const timezone = (args.timezone || 'Africa/Douala').trim()
  const currency = (args.currency || 'XAF').trim().toUpperCase()
  const country = (args.country || 'CM').trim().toUpperCase()
  const paymentMethods = (
    args['payment-methods'] || 'cash,mtn_momo,orange_money'
  )
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  const hasPharmacy = args['no-pharmacy'] !== 'true'
  const isSample = args.sample === 'true'
  const adminName = (args['admin-name'] || 'Hospital Admin').trim()
  const adminUsername = (args['admin-username'] || 'admin').trim().toLowerCase()

  if (!code || !name) {
    console.error(
      'Usage: node scripts/create-hospital.mjs --code <code> --name "<Hospital Name>" [--short-name "..."] [--colour teal|blue|green|purple|plum|slate] [--timezone Africa/Douala] [--currency XAF] [--payment-methods cash,mtn_momo,orange_money] [--no-pharmacy] [--admin-name "..."] [--admin-username admin] [--sample]',
    )
    process.exit(1)
  }

  const shortName = await resolveShortName(name, args['short-name'])

  const modules = hasPharmacy
    ? ['cashier', 'patients', 'pharmacy', 'inventory', 'reports', 'settings']
    : ['cashier', 'patients', 'reports', 'settings']

  const adminClient = createScriptAdminClient(config)
  const password = generateOneTimePassword()
  const email = `${adminUsername}.${code}@${config.staffEmailDomain}`
  const clinicId = randomUUID()
  const staffId = randomUUID()

  const { data: createdAuth, error: authErr } =
    await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        clinic_id: clinicId,
        username: adminUsername,
      },
    })

  if (authErr || !createdAuth?.user) {
    throw new Error(
      `Failed creating first admin user: ${authErr?.message ?? 'unknown error'}`,
    )
  }

  try {
    const { error: clinicErr } = await adminClient.from('clinics').insert({
      id: clinicId,
      code,
      name,
      short_name: shortName,
      is_sample: isSample,
      main_colour: colour,
      country,
      currency,
      time_zone: timezone,
      payment_methods: paymentMethods,
      modules,
      payment_status: 'active',
      data_version: 1,
      last_seq: 1,
      seq: 1,
    })
    if (clinicErr) throw clinicErr

    const { error: staffErr } = await adminClient.from('staff').insert({
      id: staffId,
      clinic_id: clinicId,
      user_id: createdAuth.user.id,
      full_name: adminName,
      username: adminUsername,
      roles: ['admin'],
      active: true,
      must_change_password: true,
      seq: 1,
    })
    if (staffErr) throw staffErr

    if (args['simulate-failure'] === 'true') {
      throw new Error(
        'Simulated halfway failure after creating clinic and admin',
      )
    }

    const pubClient = createScriptPublishableClient(config)
    const { data: signInData, error: signInErr } =
      await pubClient.auth.signInWithPassword({ email, password })
    if (signInErr || !signInData.session) {
      throw new Error(
        `Failed signing in as new admin for brand-files: ${signInErr?.message ?? 'no session'}`,
      )
    }

    const icons = await generateBrandIconsWithChromium({
      name,
      shortName,
      colour,
    })
    const brandResult = await publishBrandFilesAsAdmin({
      supabaseUrl: config.supabaseUrl,
      adminAccessToken: signInData.session.access_token,
      hospitalCode: code,
      icons,
    })

    console.log('Hospital created successfully.')
    console.log(`Hospital URL: ${config.appUrl}/h/${code}/`)
    console.log(`Brand manifest: ${brandResult.manifestUrl}`)
    console.log(`Admin username: ${adminUsername}`)
    console.log(`One-time password (shown once): ${password}`)
  } catch (err) {
    const cleanupErrors = []
    try {
      const { error: dbCleanupErr } = await adminClient.rpc(
        'mpg_cleanup_failed_hospital_setup',
        { p_clinic_id: clinicId },
      )
      if (dbCleanupErr) cleanupErrors.push(dbCleanupErr.message)
    } catch (cleanupEx) {
      cleanupErrors.push(
        cleanupEx instanceof Error ? cleanupEx.message : String(cleanupEx),
      )
    }

    try {
      const { error: authCleanupErr } = await adminClient.auth.admin.deleteUser(
        createdAuth.user.id,
      )
      if (authCleanupErr) cleanupErrors.push(authCleanupErr.message)
    } catch (cleanupEx) {
      cleanupErrors.push(
        cleanupEx instanceof Error ? cleanupEx.message : String(cleanupEx),
      )
    }

    if (cleanupErrors.length > 0) {
      console.error(`Cleanup failed after error: ${cleanupErrors.join('; ')}`)
    }
    throw err
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
