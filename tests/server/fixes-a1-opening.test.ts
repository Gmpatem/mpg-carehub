import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

function loadScriptsEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  const envFile = path.resolve('.env.scripts.local')
  if (existsSync(envFile)) {
    for (const rawLine of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const idx = line.indexOf('=')
      if (idx <= 0) continue
      out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
    }
  }
  return { ...out, ...(process.env as Record<string, string>) }
}

const env = loadScriptsEnv()
const SUPABASE_URL = (env.SUPABASE_URL || 'http://127.0.0.1:54321').replace(
  /\/+$/,
  '',
)
const PUBLISHABLE_KEY =
  env.VITE_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY || ''
const SECRET_KEY = env.SUPABASE_SECRET_KEY || ''
const STAFF_DOMAIN = env.STAFF_EMAIL_DOMAIN || 'staff.mpgcarehub.local'

const admin = createClient(SUPABASE_URL, SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const makePub = () =>
  createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

describe('Fix 1: stock.opening refuses existing stock movements in same product+location', () => {
  const code = `fx1-${randomUUID().slice(0, 8)}`
  const clinicId = randomUUID()
  const prodDelivered = randomUUID()
  const prodNew = randomUUID()
  const createdUsers: string[] = []
  let storeClient: ReturnType<typeof makePub>
  let deviceId = ''

  beforeAll(async () => {
    const { error: cErr } = await admin.from('clinics').insert({
      id: clinicId,
      code,
      name: `Fix 1 ${code}`,
      short_name: 'FX1',
      is_sample: true,
      main_colour: 'teal',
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
    if (cErr) throw cErr

    const email = `store1.${code}@${STAFF_DOMAIN}`
    const pw = 'TestPass123!'
    const { data: uData, error: uErr } = await admin.auth.admin.createUser({
      email,
      password: pw,
      email_confirm: true,
    })
    if (uErr || !uData.user) throw uErr ?? new Error('no user')
    createdUsers.push(uData.user.id)
    const staffId = randomUUID()
    const { error: sErr } = await admin.from('staff').insert({
      id: staffId,
      clinic_id: clinicId,
      user_id: uData.user.id,
      username: 'store1',
      full_name: 'Ruth Ndive',
      roles: ['storekeeper'],
      active: true,
      must_change_password: false,
      seq: 1,
    })
    if (sErr) throw sErr

    const { error: pErr } = await admin.from('products').insert([
      {
        id: prodDelivered,
        clinic_id: clinicId,
        name: 'Albendazole',
        strength: '400 mg',
        form: 'tablet',
        category: 'Medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 20,
        active: true,
        created_by: staffId,
        seq: 1,
      },
      {
        id: prodNew,
        clinic_id: clinicId,
        name: 'Ampicillin',
        strength: '1 g',
        form: 'injection',
        category: 'Medicine',
        smallest_unit_name: 'vial',
        low_stock_level: 10,
        active: true,
        created_by: staffId,
        seq: 1,
      },
    ])
    if (pErr) throw pErr

    storeClient = makePub()
    const { error: signErr } = await storeClient.auth.signInWithPassword({
      email,
      password: pw,
    })
    if (signErr) throw signErr

    const { data: dev } = await storeClient.rpc('register_device', {
      p_hospital_code: code,
      p_label: 'Store 1',
      p_department: 'store',
    })
    deviceId = dev.id

    // Receive stock for Albendazole (creates delivery movement in store)
    const { data: recRes, error: recErr } = await storeClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.receive',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            supplier: 'Fako',
            doc_date: '2026-12-25',
            lines: [
              {
                product_id: prodDelivered,
                batch_id: randomUUID(),
                movement_id: randomUUID(),
                batch_number: 'AB-1',
                expiry_date: '2028-06-30',
                quantity: 200,
                unit_cost: null,
              },
            ],
          },
        },
      ],
    })
    if (recErr || recRes[0]?.status !== 'ok') {
      throw new Error(
        `receive failed: ${recErr?.message ?? JSON.stringify(recRes)}`,
      )
    }
  })

  afterAll(async () => {
    await admin.from('clinics').delete().eq('id', clinicId)
    for (const uid of createdUsers) await admin.auth.admin.deleteUser(uid)
  })

  it('refuses stock.opening for a product+location with existing delivery movement even on a different batch', async () => {
    const { data: res, error } = await storeClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.opening',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            doc_date: '2026-12-25',
            product_id: prodDelivered,
            batch_id: randomUUID(),
            batch_number: 'AB-DIFF',
            expiry_date: '2029-01-31',
            quantities: [
              {
                location: 'store',
                movement_id: randomUUID(),
                quantity: 200,
              },
            ],
          },
        },
      ],
    })
    expect(error).toBeNull()
    expect(res[0]?.status).toBe('rejected')
    expect(res[0]?.reason).toBe('opening_already_exists')
  })

  it('allows multiple batches of one product in the same first count (same document_id)', async () => {
    const sharedDocId = randomUUID()
    const { data: res, error } = await storeClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.opening',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            document_id: sharedDocId,
            doc_date: '2026-12-25',
            product_id: prodNew,
            batch_id: randomUUID(),
            batch_number: 'AMP-1',
            expiry_date: '2028-02-29',
            quantities: [
              {
                location: 'store',
                movement_id: randomUUID(),
                quantity: 40,
              },
            ],
          },
        },
        {
          op_id: randomUUID(),
          type: 'stock.opening',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            document_id: sharedDocId,
            doc_date: '2026-12-25',
            product_id: prodNew,
            batch_id: randomUUID(),
            batch_number: 'AMP-2',
            expiry_date: '2028-08-31',
            quantities: [
              {
                location: 'store',
                movement_id: randomUUID(),
                quantity: 60,
              },
            ],
          },
        },
      ],
    })
    expect(error).toBeNull()
    expect(res[0]?.status).toBe('ok')
    expect(res[1]?.status).toBe('ok')
  })
})
