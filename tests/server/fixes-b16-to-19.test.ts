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

async function pushOne(
  client: Awaited<ReturnType<typeof signInStaffClient>>,
  hospitalCode: string,
  deviceId: string,
  type: string,
  payload: Record<string, unknown>,
) {
  const now = new Date().toISOString()
  const { data, error } = await client.rpc('push_ops', {
    p_hospital_code: hospitalCode,
    p_sent_at: now,
    p_ops: [
      {
        op_id: randomUUID(),
        type,
        device_id: deviceId,
        created_at: now,
        payload,
      },
    ],
  })
  if (error) throw error
  return (data as Array<Record<string, unknown>>)[0]
}

describe('Items 16-19 server rules', () => {
  it('enforces stock requests (16), delivery fix & returns (17), product.add (18), and cash handovers (19)', async () => {
    const codeA = `fx16a-${Date.now().toString(36)}`
    const codeB = `fx16b-${Date.now().toString(36)}`
    const hospA = await createE2eHospital({
      code: codeA,
      name: 'Fix 16 Hospital A',
      shortName: 'F16A',
      staffSpecs: [
        {
          username: 'admin1',
          full_name: 'Admin One',
          roles: ['admin'],
          must_change_password: false,
        },
        {
          username: 'cashier1',
          full_name: 'Cashier One',
          roles: ['cashier'],
          must_change_password: false,
        },
        {
          username: 'pharmacist1',
          full_name: 'Pharm One',
          roles: ['pharmacist'],
          must_change_password: false,
        },
        {
          username: 'store1',
          full_name: 'Store One',
          roles: ['storekeeper'],
          must_change_password: false,
        },
        {
          username: 'accountant1',
          full_name: 'Accountant One',
          roles: ['accountant'],
          must_change_password: false,
        },
        {
          username: 'accountant2',
          full_name: 'Accountant Two',
          roles: ['accountant'],
          must_change_password: false,
        },
        {
          username: 'viewer1',
          full_name: 'Viewer One',
          roles: ['viewer'],
          must_change_password: false,
        },
        {
          username: 'cashacc1',
          full_name: 'Cash Acc',
          roles: ['cashier', 'accountant'],
          must_change_password: false,
        },
      ],
    })
    const hospB = await createE2eHospital({
      code: codeB,
      name: 'Fix 16 Hospital B',
      shortName: 'F16B',
      staffSpecs: [
        {
          username: 'accountantb',
          full_name: 'Acc B',
          roles: ['accountant'],
          must_change_password: false,
        },
      ],
    })

    const admin = makeE2eAdminClient()
    const devA = randomUUID()
    const devB = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()
    const batchId = randomUUID()
    const today = new Date().toISOString().slice(0, 10)

    try {
      const storeSpec = hospA.staff.find((s) => s.username === 'store1')!
      await admin.from('devices').insert([
        {
          id: devA,
          clinic_id: hospA.clinicId,
          device_number: 1,
          label: 'PC-1',
          department: 'office',
        },
        {
          id: devB,
          clinic_id: hospB.clinicId,
          device_number: 1,
          label: 'PC-B',
          department: 'office',
        },
      ])
      await admin.from('products').insert({
        id: prodId,
        clinic_id: hospA.clinicId,
        name: 'Paracetamol',
        strength: '500 mg',
        category: 'medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 10,
        active: true,
        created_by: storeSpec.staffId,
        seq: 1,
      })
      await admin.from('product_units').insert({
        id: unitId,
        clinic_id: hospA.clinicId,
        product_id: prodId,
        name: 'tablet',
        size: 1,
        selling_price: 50,
        active: true,
        created_by: storeSpec.staffId,
        seq: 2,
      })

      const adminCli = await signInStaffClient(
        codeA,
        'admin1',
        hospA.staff.find((s) => s.username === 'admin1')!.password,
      )
      const cashierCli = await signInStaffClient(
        codeA,
        'cashier1',
        hospA.staff.find((s) => s.username === 'cashier1')!.password,
      )
      const pharmCli = await signInStaffClient(
        codeA,
        'pharmacist1',
        hospA.staff.find((s) => s.username === 'pharmacist1')!.password,
      )
      const storeCli = await signInStaffClient(
        codeA,
        'store1',
        storeSpec.password,
      )
      const acc1Cli = await signInStaffClient(
        codeA,
        'accountant1',
        hospA.staff.find((s) => s.username === 'accountant1')!.password,
      )
      const acc2Cli = await signInStaffClient(
        codeA,
        'accountant2',
        hospA.staff.find((s) => s.username === 'accountant2')!.password,
      )
      const viewerCli = await signInStaffClient(
        codeA,
        'viewer1',
        hospA.staff.find((s) => s.username === 'viewer1')!.password,
      )
      const cashAccCli = await signInStaffClient(
        codeA,
        'cashacc1',
        hospA.staff.find((s) => s.username === 'cashacc1')!.password,
      )
      const accBCli = await signInStaffClient(
        codeB,
        'accountantb',
        hospB.staff.find((s) => s.username === 'accountantb')!.password,
      )

      // ------------------------------------------------------------------
      // Item 17: Initial delivery of 100, then fix_delivery to 10 (delta -90)
      // ------------------------------------------------------------------
      const deliveryDocId = randomUUID()
      const recvRes = await pushOne(storeCli, codeA, devA, 'stock.receive', {
        document_id: deliveryDocId,
        doc_date: today,
        supplier: 'CENAME',
        supplier_invoice: 'INV-100',
        note: null,
        lines: [
          {
            movement_id: randomUUID(),
            product_id: prodId,
            batch_id: batchId,
            batch_number: 'B1',
            expiry_date: '2028-12-31',
            quantity: 100,
            unit_cost: 20,
            cost_unit_name: 'tablet',
            cost_unit_size: 1,
          },
        ],
      })
      expect(recvRes.status).toBe('ok')

      // Wrong role refused for fix_delivery
      const badFixRole = await pushOne(
        cashierCli,
        codeA,
        devA,
        'stock.fix_delivery',
        {
          document_id: randomUUID(),
          fixes_document_id: deliveryDocId,
          doc_date: today,
          note: 'Wrong role',
          lines: [
            {
              movement_id: randomUUID(),
              product_id: prodId,
              batch_id: batchId,
              batch_number: 'B1',
              expiry_date: '2028-12-31',
              expected_quantity: 100,
              right_quantity: 10,
            },
          ],
        },
      )
      expect(badFixRole.reason).toBe('forbidden_role')

      // Storekeeper fixes delivery 100 -> 10
      const fixDocId = randomUUID()
      const fixRes = await pushOne(
        storeCli,
        codeA,
        devA,
        'stock.fix_delivery',
        {
          document_id: fixDocId,
          fixes_document_id: deliveryDocId,
          doc_date: today,
          note: 'Typed 100 instead of 10',
          lines: [
            {
              movement_id: randomUUID(),
              product_id: prodId,
              batch_id: batchId,
              batch_number: 'B1',
              expiry_date: '2028-12-31',
              expected_quantity: 100,
              right_quantity: 10,
            },
          ],
        },
      )
      expect(fixRes.status).toBe('ok')

      // Original delivery movement unchanged (+100), stock level now 10
      const { data: origMovs } = await admin
        .from('stock_movements')
        .select('quantity')
        .eq('document_id', deliveryDocId)
      expect(origMovs?.[0]?.quantity).toBe(100)

      const { data: fixMovs } = await admin
        .from('stock_movements')
        .select('quantity')
        .eq('document_id', fixDocId)
      expect(fixMovs?.[0]?.quantity).toBe(-90)

      const { data: lvlAfterFix } = await admin
        .from('stock_levels')
        .select('quantity')
        .eq('batch_id', batchId)
        .eq('location', 'store')
        .single()
      expect(lvlAfterFix?.quantity).toBe(10)

      // ------------------------------------------------------------------
      // Item 16: Stock request (wrong roles refused, no stock change, two answers saved)
      // ------------------------------------------------------------------
      const reqId = randomUUID()
      const badReqRole = await pushOne(
        cashierCli,
        codeA,
        devA,
        'stock.request',
        { id: reqId, lines: [{ product_id: prodId, quantity: 5 }], note: null },
      )
      expect(badReqRole.reason).toBe('forbidden_role')

      const okReq = await pushOne(pharmCli, codeA, devA, 'stock.request', {
        id: reqId,
        lines: [{ product_id: prodId, quantity: 5 }],
        note: 'Need soon',
      })
      expect(okReq.status).toBe('ok')

      // Stock unchanged by request
      const { data: lvlAfterReq } = await admin
        .from('stock_levels')
        .select('quantity')
        .eq('batch_id', batchId)
        .eq('location', 'store')
        .single()
      expect(lvlAfterReq?.quantity).toBe(10)

      // Two answers (transfers) to the same request are both saved
      const t1 = await pushOne(storeCli, codeA, devA, 'stock.transfer', {
        document_id: randomUUID(),
        doc_date: today,
        direction: 'to_pharmacy',
        request_id: reqId,
        note: 'First answer',
        lines: [
          {
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
            product_id: prodId,
            batch_id: batchId,
            is_not_known: false,
            quantity: 3,
          },
        ],
      })
      expect(t1.status).toBe('ok')
      const t2 = await pushOne(storeCli, codeA, devA, 'stock.transfer', {
        document_id: randomUUID(),
        doc_date: today,
        direction: 'to_pharmacy',
        request_id: reqId,
        note: 'Second answer',
        lines: [
          {
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
            product_id: prodId,
            batch_id: batchId,
            is_not_known: false,
            quantity: 2,
          },
        ],
      })
      expect(t2.status).toBe('ok')

      const { data: reqRow } = await admin
        .from('stock_requests')
        .select('status')
        .eq('id', reqId)
        .single()
      expect(reqRow?.status).toBe('sent')

      // ------------------------------------------------------------------
      // Item 18: Storekeeper can add a product without price, cannot edit one
      // ------------------------------------------------------------------
      const newProdId = randomUUID()
      const newUnitId = randomUUID()
      const addProdRes = await pushOne(storeCli, codeA, devA, 'product.add', {
        id: newProdId,
        name: 'Zinc Sulfate',
        strength: '20 mg',
        form: 'tablet',
        category: 'medicine',
        smallest_unit_id: newUnitId,
        smallest_unit_name: 'tablet',
      })
      expect(addProdRes.status).toBe('ok')

      // Duplicate product.add refused
      const dupAddRes = await pushOne(storeCli, codeA, devA, 'product.add', {
        id: newProdId,
        name: 'Zinc Modified',
        category: 'medicine',
        smallest_unit_id: randomUUID(),
        smallest_unit_name: 'tablet',
      })
      expect(dupAddRes.reason).toBe('product_already_exists')

      // Storekeeper cannot call product.save
      const badSave = await pushOne(storeCli, codeA, devA, 'product.save', {
        id: newProdId,
        name: 'Zinc Modified',
        category: 'medicine',
        smallest_unit_name: 'tablet',
        low_stock_level: 0,
        active: true,
        units: [{ id: newUnitId, name: 'tablet', size: 1, selling_price: 100 }],
      })
      expect(badSave.reason).toBe('forbidden_role')

      // ------------------------------------------------------------------
      // Item 19: Cash handovers
      // ------------------------------------------------------------------
      const visitId = randomUUID()
      const payId = randomUUID()
      const closingId = randomUUID()
      const ownClosingId = randomUUID()
      const cashAccSpec = hospA.staff.find((s) => s.username === 'cashacc1')!

      await admin.from('visits').insert({
        id: visitId,
        clinic_id: hospA.clinicId,
        visit_number: 'V-1001',
        opened_at: new Date().toISOString(),
        is_walk_in: true,
        is_emergency: false,
        created_by: cashAccSpec.staffId,
        seq: 10,
      })
      await admin.from('cash_closings').insert([
        {
          id: closingId,
          clinic_id: hospA.clinicId,
          cashier_id: hospA.staff.find((s) => s.username === 'cashier1')!
            .staffId,
          device_id: devA,
          closed_at: new Date().toISOString(),
          expected_by_method: { cash: 50000 },
          corrections_by_method: {},
          counted_cash: 50000,
          difference: 0,
          created_by: hospA.staff.find((s) => s.username === 'cashier1')!
            .staffId,
          seq: 11,
        },
        {
          id: ownClosingId,
          clinic_id: hospA.clinicId,
          cashier_id: cashAccSpec.staffId,
          device_id: devA,
          closed_at: new Date().toISOString(),
          expected_by_method: { cash: 10000 },
          corrections_by_method: {},
          counted_cash: 10000,
          difference: 0,
          created_by: cashAccSpec.staffId,
          seq: 12,
        },
      ])
      void payId

      // Wrong roles refused
      for (const cli of [cashierCli, pharmCli, storeCli, viewerCli]) {
        const res = await pushOne(cli, codeA, devA, 'cash.receive', {
          id: randomUUID(),
          closing_id: closingId,
          amount_received: 50000,
        })
        expect(res.reason).toBe('forbidden_role')
      }

      // Own closing refused
      const ownRes = await pushOne(cashAccCli, codeA, devA, 'cash.receive', {
        id: randomUUID(),
        closing_id: ownClosingId,
        amount_received: 10000,
      })
      expect(ownRes.reason).toBe('own_closing_forbidden')

      // Another hospital refused
      const crossRes = await pushOne(accBCli, codeB, devB, 'cash.receive', {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 50000,
      })
      expect(crossRes.reason).toBe('clinic_conflict')

      // Difference without reason refused
      const noReasonRes = await pushOne(acc1Cli, codeA, devA, 'cash.receive', {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 48000,
      })
      expect(noReasonRes.reason).toBe('reason_required')

      // First confirmation (with diff & reason) saved
      const h1Id = randomUUID()
      const h1Res = await pushOne(acc1Cli, codeA, devA, 'cash.receive', {
        id: h1Id,
        closing_id: closingId,
        amount_received: 48000,
        reason: '2,000 note missing',
      })
      expect(h1Res.status).toBe('ok')

      // Second confirmation on same closing saved + creates 1 cash_confirmed_twice issue
      const h2Res = await pushOne(acc2Cli, codeA, devA, 'cash.receive', {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 50000,
      })
      expect(h2Res.status).toBe('ok')

      const { data: twiceIssues } = await admin
        .from('issues')
        .select('id, kind')
        .eq('clinic_id', hospA.clinicId)
        .eq('kind', 'cash_confirmed_twice')
      expect(twiceIssues?.length).toBe(1)

      // Correction allowed by Admin
      const corrRes = await pushOne(adminCli, codeA, devA, 'cash.receive', {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 50000,
        reason: 'Found the 2,000 note',
        corrects_handover_id: h1Id,
      })
      expect(corrRes.status).toBe('ok')

      // Handover row cannot be updated or deleted
      const { error: updErr } = await admin
        .from('cash_handovers')
        .update({ amount_received: 1 })
        .eq('id', h1Id)
      expect(updErr).toBeTruthy()
      const { error: delErr } = await admin
        .from('cash_handovers')
        .delete()
        .eq('id', h1Id)
      expect(delErr).toBeTruthy()
    } finally {
      await deleteE2eHospital(codeA)
      await deleteE2eHospital(codeB)
    }
  })
})
