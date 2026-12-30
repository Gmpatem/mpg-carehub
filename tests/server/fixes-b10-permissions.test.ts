import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
} from '../e2e/helpers/supabaseE2e.js'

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
const SUPABASE_URL = (env.SUPABASE_URL || 'http://127.0.0.1:64321').replace(
  /\/+$/,
  '',
)
const PUBLISHABLE_KEY =
  env.VITE_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY || ''
const STAFF_DOMAIN = env.STAFF_EMAIL_DOMAIN || 'staff.mpgcarehub.local'

async function signInStaffClient(
  code: string,
  username: string,
  password: string,
) {
  const client = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await client.auth.signInWithPassword({
    email: `${username}.${code}@${STAFF_DOMAIN}`,
    password,
  })
  if (error) throw error
  return client
}

describe('Item 10: Pharmacist permissions and server guards', () => {
  it('allows pharmacist patient.create, product-only visit.open/bill.add_items, and unpaid/undispensed product cancel; refuses services, patient.update, paid bills, and dispensed items', async () => {
    const code = `fx10-${Date.now().toString(36)}`
    const hosp = await createE2eHospital({
      code,
      name: 'Fix 10 Hospital',
      shortName: 'FX10',
      staffSpecs: [
        {
          username: 'cashier1',
          full_name: 'Grace Ndi',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'pharmacist1',
          full_name: 'Joseph Tabi',
          roles: ['pharmacist'],
          must_change_password: false,
        },
        {
          username: 'store1',
          full_name: 'Ruth Ndive',
          roles: ['storekeeper'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const cashierSpec = hosp.staff.find((s) => s.username === 'cashier1')!
    const pharmSpec = hosp.staff.find((s) => s.username === 'pharmacist1')!
    const storeSpec = hosp.staff.find((s) => s.username === 'store1')!

    const consultId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()
    const batchId = randomUUID()
    const devId = randomUUID()

    await admin.from('services').insert({
      id: consultId,
      clinic_id: hosp.clinicId,
      name: 'Consultation',
      category: 'consultation',
      price: 2000,
      active: true,
      created_by: cashierSpec.staffId,
      seq: 2,
    })
    await admin.from('products').insert({
      id: prodId,
      clinic_id: hosp.clinicId,
      name: 'Amoxicillin',
      strength: '500 mg',
      form: 'capsule',
      category: 'Medicine',
      smallest_unit_name: 'capsule',
      low_stock_level: 10,
      active: true,
      created_by: storeSpec.staffId,
      seq: 3,
    })
    await admin.from('product_units').insert({
      id: unitId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      name: 'capsule',
      size: 1,
      selling_price: 200,
      active: true,
      created_by: storeSpec.staffId,
      seq: 4,
    })
    await admin.from('batches').insert({
      id: batchId,
      clinic_id: hosp.clinicId,
      product_id: prodId,
      batch_number: 'AX1',
      expiry_date: '2028-06-30',
      created_by: storeSpec.staffId,
      seq: 5,
    })
    await admin.from('stock_levels').insert({
      id: randomUUID(),
      clinic_id: hosp.clinicId,
      product_id: prodId,
      batch_id: batchId,
      location: 'pharmacy',
      quantity: 20,
      created_by: storeSpec.staffId,
      seq: 6,
    })
    await admin.from('devices').insert({
      id: devId,
      clinic_id: hosp.clinicId,
      device_number: 1,
      label: 'Pharmacy 1',
      department: 'pharmacy',
      created_by: pharmSpec.staffId,
      seq: 7,
    })
    await admin.from('clinics').update({ last_seq: 7 }).eq('id', hosp.clinicId)

    try {
      const pharmClient = await signInStaffClient(
        code,
        'pharmacist1',
        pharmSpec.password,
      )
      const cashierClient = await signInStaffClient(
        code,
        'cashier1',
        cashierSpec.password,
      )

      const now = new Date().toISOString()
      const push = async (
        client: typeof pharmClient,
        ops: Array<Record<string, unknown>>,
      ) => {
        const { data, error } = await client.rpc('push_ops', {
          p_hospital_code: code,
          p_ops: ops,
          p_sent_at: now,
        })
        if (error) throw error
        return data as Array<{
          op_id: string
          status: string
          reason?: string
        }>
      }

      // 1. Pharmacist CAN patient.create, CANNOT patient.update
      const patId = randomUUID()
      const r1 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: devId,
          created_at: now,
          payload: {
            id: patId,
            patient_number: 'P-0001',
            full_name: 'Pauline Tabi',
            sex: 'female',
            birth_date: '1990-05-01',
            birth_date_is_estimated: false,
            is_unknown_patient: false,
          },
        },
        {
          op_id: randomUUID(),
          type: 'patient.update',
          device_id: devId,
          created_at: now,
          payload: { id: patId, full_name: 'Pauline Renamed' },
        },
      ])
      expect(r1[0].status).toBe('ok')
      expect(r1[1].status).toBe('rejected')
      expect(r1[1].reason).toBe('forbidden_role')

      // 2. Pharmacist CAN open ordinary visit & walk-in with product only, and stock does NOT change
      const ordVisitId = randomUUID()
      const ordProdItemId = randomUUID()
      const walkVisitId = randomUUID()
      const r2 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: devId,
          created_at: now,
          payload: {
            id: ordVisitId,
            patient_id: patId,
            visit_number: 'V-00001',
            opened_at: now,
            is_walk_in: false,
            is_emergency: false,
            items: [
              {
                id: ordProdItemId,
                kind: 'product',
                product_id: prodId,
                name: 'Amoxicillin 500 mg',
                unit_name: 'capsule',
                unit_size: 1,
                quantity: 2,
                unit_price: 200,
                amount: 400,
              },
            ],
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: devId,
          created_at: now,
          payload: {
            id: walkVisitId,
            patient_id: null,
            visit_number: 'V-00002',
            opened_at: now,
            is_walk_in: true,
            buyer_name: 'Walk Buyer',
            is_emergency: false,
            items: [
              {
                id: randomUUID(),
                kind: 'product',
                product_id: prodId,
                name: 'Amoxicillin 500 mg',
                unit_name: 'capsule',
                unit_size: 1,
                quantity: 3,
                unit_price: 200,
                amount: 600,
              },
            ],
          },
        },
      ])
      expect(r2[0].status).toBe('ok')
      expect(r2[1].status).toBe('ok')

      // Stock must NOT change when lists are sent
      const { data: stockRow } = await admin
        .from('stock_levels')
        .select('quantity')
        .eq('batch_id', batchId)
        .eq('location', 'pharmacy')
        .single()
      expect(stockRow?.quantity).toBe(20)

      // 3. Pharmacist CANNOT include a service in visit.open or bill.add_items
      const r3 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: devId,
          created_at: now,
          payload: {
            id: randomUUID(),
            patient_id: patId,
            visit_number: 'V-00003',
            opened_at: now,
            is_walk_in: false,
            is_emergency: false,
            items: [
              {
                id: randomUUID(),
                kind: 'service',
                service_id: consultId,
                name: 'Consultation',
                unit_name: 'service',
                unit_size: 1,
                quantity: 1,
                unit_price: 2000,
                amount: 2000,
              },
            ],
          },
        },
        {
          op_id: randomUUID(),
          type: 'bill.add_items',
          device_id: devId,
          created_at: now,
          payload: {
            visit_id: ordVisitId,
            items: [
              {
                id: randomUUID(),
                kind: 'service',
                service_id: consultId,
                name: 'Consultation',
                unit_name: 'service',
                unit_size: 1,
                quantity: 1,
                unit_price: 2000,
                amount: 2000,
              },
            ],
          },
        },
      ])
      expect(r3[0].status).toBe('rejected')
      expect(r3[0].reason).toBe('products_only_for_pharmacist')
      expect(r3[1].status).toBe('rejected')
      expect(r3[1].reason).toBe('products_only_for_pharmacist')

      // 4. Pharmacist CAN cancel an undispensed product on an unpaid bill
      const r4 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'bill.cancel_item',
          device_id: devId,
          created_at: now,
          payload: { bill_item_id: ordProdItemId, reason: 'Wrong item' },
        },
      ])
      expect(r4[0].status).toBe('ok')

      // 5. Cashier adds a service + another product; pharmacist CANNOT cancel the service
      const svcItemId = randomUUID()
      const prodItem2Id = randomUUID()
      const prodItem3Id = randomUUID()
      const r5 = await push(cashierClient, [
        {
          op_id: randomUUID(),
          type: 'bill.add_items',
          device_id: devId,
          created_at: now,
          payload: {
            visit_id: ordVisitId,
            items: [
              {
                id: svcItemId,
                kind: 'service',
                service_id: consultId,
                name: 'Consultation',
                unit_name: 'service',
                unit_size: 1,
                quantity: 1,
                unit_price: 2000,
                amount: 2000,
              },
              {
                id: prodItem2Id,
                kind: 'product',
                product_id: prodId,
                name: 'Amoxicillin 500 mg',
                unit_name: 'capsule',
                unit_size: 1,
                quantity: 1,
                unit_price: 200,
                amount: 200,
              },
              {
                id: prodItem3Id,
                kind: 'product',
                product_id: prodId,
                name: 'Amoxicillin 500 mg',
                unit_name: 'capsule',
                unit_size: 1,
                quantity: 1,
                unit_price: 200,
                amount: 200,
              },
            ],
          },
        },
      ])
      expect(r5[0].status).toBe('ok')

      const r6 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'bill.cancel_item',
          device_id: devId,
          created_at: now,
          payload: { bill_item_id: svcItemId, reason: 'Try service' },
        },
      ])
      expect(r6[0].status).toBe('rejected')
      expect(r6[0].reason).toBe('products_only_for_pharmacist')

      // 6. Pharmacist dispenses prodItem2 -> CANNOT cancel it
      const r7 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'dispense.record',
          device_id: devId,
          created_at: now,
          payload: {
            visit_id: ordVisitId,
            dispenses: [
              {
                id: randomUUID(),
                bill_item_id: prodItem2Id,
                quantity: 1,
                batches: [
                  {
                    batch_id: batchId,
                    movement_id: randomUUID(),
                    quantity: 1,
                  },
                ],
              },
            ],
          },
        },
      ])
      expect(r7[0].status).toBe('ok')

      const r8 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'bill.cancel_item',
          device_id: devId,
          created_at: now,
          payload: { bill_item_id: prodItem2Id, reason: 'Already given' },
        },
      ])
      expect(r8[0].status).toBe('rejected')
      expect(r8[0].reason).toBe('item_already_dispensed')

      // 7. Cashier records a payment -> pharmacist CANNOT cancel prodItem3
      const payRes = await push(cashierClient, [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: devId,
          created_at: now,
          payload: {
            id: randomUUID(),
            visit_id: ordVisitId,
            receipt_number: 'C1-00001',
            kind: 'payment',
            method: 'cash',
            amount: 200,
            taken_at: now,
          },
        },
      ])
      expect(payRes[0].status).toBe('ok')
      const r9 = await push(pharmClient, [
        {
          op_id: randomUUID(),
          type: 'bill.cancel_item',
          device_id: devId,
          created_at: now,
          payload: { bill_item_id: prodItem3Id, reason: 'After payment' },
        },
      ])
      expect(r9[0].status).toBe('rejected')
      expect(r9[0].reason).toBe('bill_has_payments')
    } finally {
      await deleteE2eHospital(code)
    }
  })
})
