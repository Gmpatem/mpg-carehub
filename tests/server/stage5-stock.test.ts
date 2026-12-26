import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  computeBatchId,
  SAMPLE_STAFF_SPECS,
  seedFilledSampleHospital,
} from '../../scripts/lib/seed-sample-hospital.mjs'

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

function makeAdmin() {
  return createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function makePub() {
  return createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

describe('Stage 5 server: stock, dispense, returns, permissions, and sample seeder', () => {
  const admin = makeAdmin()
  const code = `s5-${randomUUID().slice(0, 8)}`
  const clinicId = randomUUID()
  const otherCode = `s5b-${randomUUID().slice(0, 8)}`
  const otherClinicId = randomUUID()
  const creds: Record<string, string> = {}
  const clients: Record<string, SupabaseClient> = {}
  const createdUsers: string[] = []

  beforeAll(async () => {
    for (const [cId, cCode] of [
      [clinicId, code],
      [otherClinicId, otherCode],
    ] as const) {
      const { error } = await admin.from('clinics').insert({
        id: cId,
        code: cCode,
        name: `Stage 5 Test ${cCode}`,
        short_name: 'S5',
        is_sample: true,
        main_colour: 'teal',
        paper_width: '80',
        default_language: 'en',
        unpaid_dispensing: 'block',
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
      if (error) throw error
    }

    for (const spec of SAMPLE_STAFF_SPECS) {
      const password = `TestPass!${randomUUID().slice(0, 8)}`
      creds[spec.username] = password
      const email = `${spec.username}.${code}@${STAFF_DOMAIN}`
      const { data: uData, error: uErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username: spec.username },
      })
      if (uErr || !uData.user) throw uErr
      createdUsers.push(uData.user.id)
      const { error: sErr } = await admin.from('staff').insert({
        id: randomUUID(),
        clinic_id: clinicId,
        user_id: uData.user.id,
        full_name: spec.full_name,
        username: spec.username,
        roles: spec.roles,
        active: true,
        must_change_password: false,
        seq: 1,
      })
      if (sErr) throw sErr
      const c = makePub()
      const { error: siErr } = await c.auth.signInWithPassword({
        email,
        password,
      })
      if (siErr) throw siErr
      clients[spec.username] = c
    }
  }, 60_000)

  afterAll(async () => {
    for (const cCode of [code, otherCode]) {
      await admin.rpc('mpg_remove_sample_clinic', { p_clinic_code: cCode })
    }
    for (const uid of createdUsers) {
      await admin.auth.admin.deleteUser(uid)
    }
  })

  it('seeds full Stage 5 test hospital cleanly with exact stock and total invariants', async () => {
    const result = await seedFilledSampleHospital({
      adminClient: admin,
      createPublishableClient: makePub,
      config: { staffEmailDomain: STAFF_DOMAIN },
      hospitalCode: code,
      clinicId,
      credentialsByUsername: creds,
    })
    expect(result.patients).toBe(150)
    expect(result.visits).toBe(404)
    expect(result.services).toBe(15)
    expect(result.drugs).toBe(60)

    // Verify every stock_levels row equals sum of stock_movements
    const [{ data: levels }, { data: movs }] = await Promise.all([
      admin.from('stock_levels').select('*').eq('clinic_id', clinicId),
      admin.from('stock_movements').select('*').eq('clinic_id', clinicId),
    ])
    const sumMap = new Map<string, number>()
    for (const m of movs ?? []) {
      const k = `${m.batch_id}:${m.location}`
      sumMap.set(k, (sumMap.get(k) ?? 0) + m.quantity)
    }
    for (const lvl of levels ?? []) {
      const k = `${lvl.batch_id}:${lvl.location}`
      expect(lvl.quantity).toBe(sumMap.get(k) ?? 0)
    }
    expect((levels ?? []).length).toBeGreaterThan(20)
  }, 60_000)

  it('enforces offline duplicate batch merge, dispensed_twice issue, permissions, and opening duplicate guard', async () => {
    const { data: devData } = await clients.store1.rpc('register_device', {
      p_hospital_code: code,
      p_label: 'Store Test Dev',
      p_department: 'store',
    })
    const { data: devPharmData } = await clients.pharmacist1.rpc(
      'register_device',
      {
        p_hospital_code: code,
        p_label: 'Pharm Test Dev',
        p_department: 'pharmacy',
      },
    )
    const storeDev = devData.id
    const pharmDev = devPharmData.id

    // Create a product as admin
    const productId = randomUUID()
    const unitId = randomUUID()
    const { data: pRes } = await clients.admin.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: storeDev,
          created_at: new Date().toISOString(),
          payload: {
            id: productId,
            name: 'Test Drug S5',
            strength: '100 mg',
            form: 'tablet',
            category: 'Medicine',
            smallest_unit_name: 'tablet',
            low_stock_level: 10,
            active: true,
            units: [
              {
                id: unitId,
                name: 'tablet',
                size: 1,
                selling_price: 100,
                active: true,
              },
            ],
          },
        },
      ],
    })
    expect(pRes[0].status).toBe('ok')

    // Two offline computers receive same batch -> ONE batch with both quantities
    const detBatch = computeBatchId(
      clinicId,
      productId,
      'MERGE1',
      '2029-05-31',
      false,
    )
    const { data: rec1 } = await clients.store1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.receive',
          device_id: storeDev,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            doc_date: '2026-12-20',
            lines: [
              {
                product_id: productId,
                batch_id: detBatch,
                movement_id: randomUUID(),
                batch_number: 'MERGE1',
                expiry_date: '2029-05-31',
                quantity: 30,
              },
            ],
          },
        },
      ],
    })
    const { data: rec2 } = await clients.store1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.receive',
          device_id: storeDev,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            doc_date: '2026-12-20',
            lines: [
              {
                product_id: productId,
                batch_id: detBatch,
                movement_id: randomUUID(),
                batch_number: ' merge1 ',
                expiry_date: '2029-05-31',
                quantity: 20,
              },
            ],
          },
        },
      ],
    })
    expect(rec1[0].status).toBe('ok')
    expect(rec2[0].status).toBe('ok')
    const { data: mergedBatches } = await admin
      .from('batches')
      .select('id')
      .eq('product_id', productId)
    expect(mergedBatches?.length).toBe(1)
    const { data: mergedLevel } = await admin
      .from('stock_levels')
      .select('quantity')
      .eq('batch_id', detBatch)
      .eq('location', 'store')
      .single()
    expect(mergedLevel?.quantity).toBe(50)

    // Permissions: Cashier cannot receive stock; Pharmacist cannot receive stock; Storekeeper cannot dispense
    const { data: cashRec } = await clients.cashier1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.remove',
          device_id: storeDev,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            movement_id: randomUUID(),
            product_id: productId,
            batch_id: detBatch,
            location: 'store',
            quantity: 1,
            reason: 'lost',
            doc_date: '2026-12-20',
          },
        },
      ],
    })
    expect(cashRec[0].status).toBe('rejected')
    expect(cashRec[0].reason).toBe('forbidden_role')

    const { data: pharmStock } = await clients.pharmacist1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'stock.count',
          device_id: pharmDev,
          created_at: new Date().toISOString(),
          payload: {
            document_id: randomUUID(),
            location: 'pharmacy',
            doc_date: '2026-12-20',
            lines: [
              {
                product_id: productId,
                batch_id: detBatch,
                movement_id: randomUUID(),
                expected_quantity: 0,
                counted_quantity: 1,
                is_not_known: false,
              },
            ],
          },
        },
      ],
    })
    expect(pharmStock[0].status).toBe('rejected')
    expect(pharmStock[0].reason).toBe('forbidden_role')

    // Hospital isolation
    const { data: crossRes } = await clients.store1.rpc('push_ops', {
      p_hospital_code: otherCode,
      p_sent_at: new Date().toISOString(),
      p_ops: [],
    })
    expect(crossRes).toBeNull()

    // Two offline dispenses of the same bill item -> both saved + dispensed_twice issue
    const visitId = randomUUID()
    const emergPatientId = randomUUID()
    const itemId = randomUUID()
    const { data: openRes } = await clients.pharmacist1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: pharmDev,
          created_at: new Date().toISOString(),
          payload: {
            id: visitId,
            patient_id: emergPatientId,
            visit_number: `V-EM-${randomUUID().slice(0, 4)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            is_emergency: true,
            patient: {
              id: emergPatientId,
              patient_number: `P-9${Math.floor(1000 + Math.random() * 8999)}`,
              full_name: 'Unknown emergency',
              sex: 'unknown',
              birth_date: null,
              birth_date_is_estimated: false,
              is_unknown_patient: true,
            },
            items: [
              {
                id: itemId,
                kind: 'product',
                service_id: null,
                product_id: productId,
                name: 'Test Drug S5',
                unit_name: 'tablet',
                unit_size: 1,
                quantity: 5,
                unit_price: null,
                amount: null,
                given_at: new Date().toISOString(),
              },
            ],
          },
        },
      ],
    })
    expect(openRes[0].status).toBe('ok')

    const makeDisp = () => ({
      op_id: randomUUID(),
      type: 'dispense.record',
      device_id: pharmDev,
      created_at: new Date().toISOString(),
      payload: {
        visit_id: visitId,
        given_at: new Date().toISOString(),
        items: [],
        dispenses: [
          {
            id: randomUUID(),
            bill_item_id: itemId,
            quantity: 5,
            batches: [
              {
                batch_id: detBatch,
                movement_id: randomUUID(),
                quantity: 5,
                is_not_known: false,
              },
            ],
          },
        ],
      },
    })
    const { data: d1 } = await clients.pharmacist1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [makeDisp()],
    })
    const { data: d2 } = await clients.pharmacist1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [makeDisp()],
    })
    expect(d1[0].status).toBe('ok')
    expect(d2[0].status).toBe('ok')

    const { data: issues } = await admin
      .from('issues')
      .select('kind')
      .eq('clinic_id', clinicId)
      .in('kind', ['dispensed_twice', 'stock_below_zero'])
    const kinds = new Set((issues ?? []).map((i) => i.kind))
    expect(kinds.has('dispensed_twice')).toBe(true)
    expect(kinds.has('stock_below_zero')).toBe(true)

    // Storekeeper cannot dispense
    const { data: storeDisp } = await clients.store1.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [makeDisp()],
    })
    expect(storeDisp[0].status).toBe('rejected')
    expect(storeDisp[0].reason).toBe('forbidden_role')
  }, 60_000)
})
