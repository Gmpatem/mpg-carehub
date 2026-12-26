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

function formatScriptError(err) {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object') {
    const parts = []
    if ('code' in err && err.code) parts.push(`[${String(err.code)}]`)
    if ('message' in err && err.message) parts.push(String(err.message))
    if ('details' in err && err.details)
      parts.push(`details: ${String(err.details)}`)
    if ('hint' in err && err.hint) parts.push(`hint: ${String(err.hint)}`)
    if (parts.length > 0) return parts.join(' — ')
    try {
      return JSON.stringify(err)
    } catch {
      return String(err)
    }
  }
  return String(err)
}

async function removeHospital(adminClient, code) {
  const { data: existingClinic, error: fetchErr } = await adminClient
    .from('clinics')
    .select('id, code, is_sample, staff(user_id)')
    .eq('code', code)
    .maybeSingle()

  if (fetchErr) throw fetchErr
  if (!existingClinic) {
    console.log(`Hospital "${code}" does not exist.`)
    return
  }
  if (!existingClinic.is_sample) {
    throw new Error(`Refusing to delete real (non-sample) hospital "${code}".`)
  }

  const userIds = Array.isArray(existingClinic.staff)
    ? existingClinic.staff.map((s) => s.user_id).filter(Boolean)
    : []

  const { error: purgeErr } = await adminClient.rpc(
    'mpg_remove_sample_clinic',
    {
      p_clinic_code: code,
    },
  )
  if (purgeErr) throw purgeErr

  const { data: bucketFiles } = await adminClient.storage
    .from('brand')
    .list(code, { limit: 100 })
  if (bucketFiles && bucketFiles.length > 0) {
    await adminClient.storage
      .from('brand')
      .remove(bucketFiles.map((f) => `${code}/${f.name}`))
  }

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
    .select('id, is_sample')
    .eq('code', code)
    .maybeSingle()

  if (existing.data) {
    if (!existing.data.is_sample) {
      throw new Error(
        `Refusing to overwrite existing non-sample hospital "${code}".`,
      )
    }
    await removeHospital(adminClient, code)
  }

  const clinicId = randomUUID()
  const { error: clinicErr } = await adminClient.from('clinics').insert({
    id: clinicId,
    code,
    name,
    short_name: shortName,
    is_sample: true,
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

async function seedBatched(
  adminClient,
  clinicId,
  { products, patients, visits, billItems, payments },
) {
  const stepCall = async (step, offset, count) => {
    const { data, error } = await adminClient.rpc('mpg_seed_sample_step', {
      p_clinic_id: clinicId,
      p_step: step,
      p_offset: offset,
      p_count: count,
      p_total_patients: patients,
      p_total_visits: visits,
    })
    if (error) throw error
    return data
  }

  await stepCall('init', 0, 0)

  const runChunks = async (step, total, chunkSize) => {
    for (let offset = 0; offset < total; offset += chunkSize) {
      const count = Math.min(chunkSize, total - offset)
      await stepCall(step, offset, count)
    }
  }

  await runChunks('products', products, 2000)
  await runChunks('patients', patients, 2500)
  await runChunks('visits', visits, 5000)
  await runChunks('bill_items', billItems, 10000)
  await runChunks('payments', payments, 10000)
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
    await seedBatched(adminClient, clinicId, {
      products: 15,
      patients: 25,
      visits: 40,
      billItems: 80,
      payments: 35,
    })
    console.log(`Small sample hospital created: ${code}`)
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
    await seedBatched(adminClient, clinicId, {
      products: 2000,
      patients: 20000,
      visits: 60000,
      billItems: 200000,
      payments: 80000,
    })
    console.log(
      `Full benchmark sample hospital created: ${code} (20k patients, 60k visits, 200k items, 80k payments, 2k products)`,
    )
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
  console.error(formatScriptError(err))
  process.exit(1)
})
