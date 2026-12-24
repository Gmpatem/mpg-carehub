import { randomUUID } from 'node:crypto'
import {
  createScriptAdminClient,
  createScriptPublishableClient,
  generateBrandIconsWithChromium,
  generateOneTimePassword,
  parseCliArgs,
  publishBrandFilesAsAdmin,
  requireScriptConfig,
} from './lib/supabase-script.mjs'

async function removeHospital(adminClient, code) {
  const { data: staffRows } = await adminClient
    .from('clinics')
    .select('id, code, staff(user_id)')
    .eq('code', code)
    .maybeSingle()

  if (!staffRows) {
    console.log(`Hospital "${code}" does not exist.`)
    return
  }

  const userIds = Array.isArray(staffRows.staff)
    ? staffRows.staff.map((s) => s.user_id).filter(Boolean)
    : []

  const { data: bucketFiles } = await adminClient.storage
    .from('brand')
    .list(code, { limit: 100 })
  if (bucketFiles && bucketFiles.length > 0) {
    await adminClient.storage
      .from('brand')
      .remove(bucketFiles.map((f) => `${code}/${f.name}`))
  }

  const { error: purgeErr } = await adminClient.rpc(
    'mpg_remove_sample_clinic',
    {
      p_clinic_code: code,
    },
  )
  if (purgeErr) throw purgeErr

  for (const uid of userIds) {
    await adminClient.auth.admin.deleteUser(uid)
  }

  console.log(
    `Removed sample hospital "${code}" (${userIds.length} staff auth users deleted).`,
  )
}

async function createSampleStaffAndClinic(
  adminClient,
  config,
  { code, name, shortName, colour },
) {
  const existing = await adminClient
    .from('clinics')
    .select('id')
    .eq('code', code)
    .maybeSingle()
  if (existing.data) {
    await removeHospital(adminClient, code)
  }

  const clinicId = randomUUID()
  const { error: clinicErr } = await adminClient.from('clinics').insert({
    id: clinicId,
    code,
    name,
    short_name: shortName,
    main_colour: colour,
    phone: '+237 600 000 100',
    address: 'Sample Medical Road, Douala',
    receipt_footer: 'Sample receipt footer - invented data only',
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash', 'mtn_momo', 'orange_money'],
    modules: [
      'cashier',
      'patients',
      'pharmacy',
      'inventory',
      'reports',
      'settings',
    ],
    payment_status: 'active',
    data_version: 1,
    last_seq: 1,
    seq: 1,
  })
  if (clinicErr) throw clinicErr

  const staffSpecs = [
    { username: 'admin', full_name: 'Grace Ndi', roles: ['admin'] },
    { username: 'cashier1', full_name: 'Paul Tabi', roles: ['cashier'] },
    { username: 'pharm1', full_name: 'Mireille Fotso', roles: ['pharmacist'] },
    { username: 'store1', full_name: 'Samuel Ngono', roles: ['storekeeper'] },
    { username: 'viewer1', full_name: 'Claudine Mba', roles: ['viewer'] },
  ]

  let adminCreds = null
  for (const spec of staffSpecs) {
    const password = generateOneTimePassword()
    const email = `${spec.username}.${code}@${config.staffEmailDomain}`
    const { data: authData, error: authErr } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username: spec.username },
      })
    if (authErr || !authData?.user) {
      throw new Error(`Failed creating ${spec.username}: ${authErr?.message}`)
    }
    const { error: staffErr } = await adminClient.from('staff').insert({
      id: randomUUID(),
      clinic_id: clinicId,
      user_id: authData.user.id,
      full_name: spec.full_name,
      username: spec.username,
      roles: spec.roles,
      active: true,
      must_change_password: true,
      seq: 1,
    })
    if (staffErr) throw staffErr
    if (spec.username === 'admin') {
      adminCreds = { username: spec.username, email, password }
    }
  }

  const pubClient = createScriptPublishableClient(config)
  const { data: signInData, error: signInErr } =
    await pubClient.auth.signInWithPassword({
      email: adminCreds.email,
      password: adminCreds.password,
    })
  if (signInErr || !signInData.session) {
    throw new Error(`Failed signing in sample admin: ${signInErr?.message}`)
  }

  const icons = await generateBrandIconsWithChromium({
    name,
    shortName,
    colour,
  })
  await publishBrandFilesAsAdmin({
    supabaseUrl: config.supabaseUrl,
    adminAccessToken: signInData.session.access_token,
    hospitalCode: code,
    icons,
  })

  return { clinicId, adminCreds }
}

async function main() {
  const args = parseCliArgs()
  const mode = (args.mode || 'small').trim().toLowerCase()
  const config = requireScriptConfig({ requireAppAndDomain: mode !== 'remove' })
  const adminClient = createScriptAdminClient(config)

  if (mode === 'remove') {
    const code = (args.code || 'sample-small').trim().toLowerCase()
    await removeHospital(adminClient, code)
    return
  }

  if (mode === 'small') {
    const code = (args.code || 'sample-small').trim().toLowerCase()
    const { clinicId, adminCreds } = await createSampleStaffAndClinic(
      adminClient,
      config,
      {
        code,
        name: 'Sample Valley Clinic',
        shortName: 'Sample Valley',
        colour: 'teal',
      },
    )
    const { data, error } = await adminClient.rpc('mpg_seed_sample_hospital', {
      p_clinic_id: clinicId,
      p_patient_count: 25,
      p_visit_count: 40,
      p_item_count: 80,
      p_payment_count: 35,
      p_product_count: 15,
    })
    if (error) throw error
    console.log(`Small sample hospital created: ${code}`, data)
    console.log(
      `Admin login: ${adminCreds.username} / one-time password: ${adminCreds.password}`,
    )
    return
  }

  if (mode === 'full') {
    const code = (args.code || 'sample-full').trim().toLowerCase()
    const { clinicId, adminCreds } = await createSampleStaffAndClinic(
      adminClient,
      config,
      {
        code,
        name: 'Sample Full Benchmark Hospital',
        shortName: 'Sample Full',
        colour: 'blue',
      },
    )
    const { data, error } = await adminClient.rpc('mpg_seed_sample_hospital', {
      p_clinic_id: clinicId,
      p_patient_count: 20000,
      p_visit_count: 60000,
      p_item_count: 200000,
      p_payment_count: 80000,
      p_product_count: 2000,
    })
    if (error) throw error
    console.log(`Full benchmark sample hospital created: ${code}`, data)
    console.log(
      `Admin login: ${adminCreds.username} / one-time password: ${adminCreds.password}`,
    )
    return
  }

  console.error(
    'Usage: node scripts/sample-hospital.mjs --mode <small|full|remove> [--code sample-small]',
  )
  process.exit(1)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
