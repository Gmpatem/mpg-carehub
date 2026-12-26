import { randomUUID } from 'node:crypto'
import {
  createScriptAdminClient,
  createScriptPublishableClient,
  generateBrandIconsWithChromium,
  generateOneTimePassword,
  publishBrandFilesAsAdmin,
} from './supabase-script.mjs'
import {
  SAMPLE_STAFF_SPECS,
  seedFilledSampleHospital,
} from './seed-sample-hospital.mjs'

export const HOSPITAL_CODE = 'palm-valley'
const HOSPITAL_NAME = 'Palm Valley Hospital'
const HOSPITAL_SHORT_NAME = 'Palm Valley Hospital'
const HOSPITAL_COLOUR = 'teal'

async function removeSampleHospitalIfNew(adminClient, code) {
  const { data: existing, error } = await adminClient
    .from('clinics')
    .select('id, is_sample, staff(user_id)')
    .eq('code', code)
    .maybeSingle()

  if (error) throw error
  if (!existing) return { existed: false }

  if (!existing.is_sample) {
    throw new Error(
      `The hospital "${code}" is not a sample hospital, so pnpm try will never remove or overwrite it.`,
    )
  }

  const userIds = Array.isArray(existing.staff)
    ? existing.staff.map((s) => s.user_id).filter(Boolean)
    : []

  const { error: purgeErr } = await adminClient.rpc(
    'mpg_remove_sample_clinic',
    { p_clinic_code: code },
  )
  if (purgeErr) throw purgeErr

  const { data: files } = await adminClient.storage
    .from('brand')
    .list(code, { limit: 100 })
  if (files && files.length > 0) {
    await adminClient.storage
      .from('brand')
      .remove(files.map((f) => `${code}/${f.name}`))
  }

  for (const uid of userIds) {
    await adminClient.auth.admin.deleteUser(uid)
  }

  return { existed: true }
}

// Makes the filled Palm Valley sample hospital. "pnpm try" uses it on one PC and
// "pnpm online:reset" uses it on the online demo project.
// `passwords` (username -> password) keeps the same logins after a reset.
export async function ensurePalmValley(
  config,
  recreateNew,
  { passwords = {} } = {},
) {
  const adminClient = createScriptAdminClient(config)

  if (recreateNew) {
    await removeSampleHospitalIfNew(adminClient, HOSPITAL_CODE)
  } else {
    const { data: existing, error } = await adminClient
      .from('clinics')
      .select('id, is_sample')
      .eq('code', HOSPITAL_CODE)
      .maybeSingle()
    if (error) throw error
    if (existing) {
      if (!existing.is_sample) {
        throw new Error(
          `The hospital "${HOSPITAL_CODE}" is not a sample hospital and cannot be used by pnpm try.`,
        )
      }
      return { created: false, credentials: [] }
    }
  }

  const clinicId = randomUUID()
  const { error: clinicErr } = await adminClient.from('clinics').insert({
    id: clinicId,
    code: HOSPITAL_CODE,
    name: HOSPITAL_NAME,
    short_name: HOSPITAL_SHORT_NAME,
    is_sample: true,
    main_colour: HOSPITAL_COLOUR,
    phone: '+237 600 000 100',
    address: 'Sample Avenue, Douala',
    receipt_footer: 'Test data - do not use for real patients',
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash', 'mtn_momo', 'orange_money'],
    payment_request_methods: ['mtn_momo', 'orange_money'],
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

  const staffSpecs = SAMPLE_STAFF_SPECS

  const credentials = []
  const credentialsByUsername = {}
  let adminEmail = ''
  let adminPassword = ''

  for (const spec of staffSpecs) {
    const password = passwords[spec.username] || generateOneTimePassword()
    const email = `${spec.username}.${HOSPITAL_CODE}@${config.staffEmailDomain}`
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
    credentials.push({
      username: spec.username,
      roles: spec.roles.join(', '),
      password,
    })
    credentialsByUsername[spec.username] = password
    if (spec.username === 'admin') {
      adminEmail = email
      adminPassword = password
    }
  }

  const pubClient = createScriptPublishableClient(config)
  const { data: signInData, error: signInErr } =
    await pubClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPassword,
    })
  if (signInErr || !signInData.session) {
    throw new Error(`Failed signing in sample admin: ${signInErr?.message}`)
  }

  const icons = await generateBrandIconsWithChromium({
    name: HOSPITAL_NAME,
    shortName: HOSPITAL_SHORT_NAME,
    colour: HOSPITAL_COLOUR,
  })
  await publishBrandFilesAsAdmin({
    supabaseUrl: config.supabaseUrl,
    adminAccessToken: signInData.session.access_token,
    hospitalCode: HOSPITAL_CODE,
    icons,
  })

  const seedInfo = await seedFilledSampleHospital({
    adminClient,
    createPublishableClient: () => createScriptPublishableClient(config),
    config,
    hospitalCode: HOSPITAL_CODE,
    clinicId,
    credentialsByUsername,
  })

  return { created: true, credentials, barcodes: seedInfo.barcodes ?? [] }
}
