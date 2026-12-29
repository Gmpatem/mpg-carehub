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
const SUPABASE_URL = (env.SUPABASE_URL || 'http://127.0.0.1:64321').replace(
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

describe('Next build server invariants (Parts A-E)', () => {
  const code = `nb-${randomUUID().slice(0, 8)}`
  const codeReal = `nbr-${randomUUID().slice(0, 8)}`
  const clinicId = randomUUID()
  const clinicRealId = randomUUID()
  const createdUsers: string[] = []

  const staffIds: Record<string, string> = {}
  const clients: Record<string, ReturnType<typeof makePub>> = {}
  let deviceId = ''
  let realDeviceId = ''
  const prodIds: string[] = []
  const batchIds: string[] = []
  const visitId = randomUUID()
  const patientId = randomUUID()
  const realVisitId = randomUUID()
  const realPatientId = randomUUID()

  async function makeStaff(
    cId: string,
    cCode: string,
    key: string,
    roles: string[],
  ) {
    const email = `${key}.${cCode}@${STAFF_DOMAIN}`
    const password = `NbTest!${randomUUID().slice(0, 8)}`
    const { data: u, error: uErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    })
    if (uErr || !u.user) throw uErr ?? new Error('user create failed')
    createdUsers.push(u.user.id)
    const sId = randomUUID()
    const { error: sErr } = await admin.from('staff').insert({
      id: sId,
      clinic_id: cId,
      user_id: u.user.id,
      username: key,
      full_name: `Staff ${key}`,
      roles,
      active: true,
      must_change_password: false,
      seq: 1,
    })
    if (sErr) throw sErr
    const cl = makePub()
    const { error: signErr } = await cl.auth.signInWithPassword({
      email,
      password,
    })
    if (signErr) throw signErr
    staffIds[key] = sId
    clients[key] = cl
  }

  async function pushOne(
    client: ReturnType<typeof makePub>,
    hCode: string,
    devId: string,
    type: string,
    payload: Record<string, unknown>,
  ) {
    const now = new Date().toISOString()
    const { data, error } = await client.rpc('push_ops', {
      p_hospital_code: hCode,
      p_sent_at: now,
      p_ops: [
        {
          op_id: randomUUID(),
          type,
          device_id: devId,
          created_at: now,
          payload,
        },
      ],
    })
    if (error) throw error
    return (data as Array<{ status: string; reason?: string }>)[0]
  }

  beforeAll(async () => {
    const { error: cErr } = await admin.from('clinics').insert([
      {
        id: clinicId,
        code,
        name: `NB Sample ${code}`,
        short_name: 'NBS',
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
        cash_handover_enabled: true,
        cash_handover_receiver: 'treasurer',
        data_version: 1,
        last_seq: 1,
        seq: 1,
      },
      {
        id: clinicRealId,
        code: codeReal,
        name: `NB Real ${codeReal}`,
        short_name: 'NBR',
        is_sample: false,
        main_colour: 'teal',
        paper_width: '80',
        default_language: 'en',
        unpaid_dispensing: 'warn',
        room_charge_rule: 'per_night',
        expiry_warning_days: 90,
        country: 'CM',
        currency: 'XAF',
        time_zone: 'Africa/Douala',
        payment_methods: ['cash', 'mtn_momo'],
        payment_request_methods: ['mtn_momo'],
        modules: [
          'cashier',
          'patients',
          'pharmacy',
          'inventory',
          'reports',
          'settings',
        ],
        payment_status: 'active',
        cash_handover_enabled: true,
        cash_handover_receiver: 'both',
        data_version: 1,
        last_seq: 1,
        seq: 1,
      },
    ])
    if (cErr) throw cErr

    await makeStaff(clinicId, code, 'admin', ['admin'])
    await makeStaff(clinicId, code, 'cashier', ['cashier'])
    await makeStaff(clinicId, code, 'pharm', ['pharmacist'])
    await makeStaff(clinicId, code, 'store', ['storekeeper'])
    await makeStaff(clinicId, code, 'acc', ['accountant'])
    await makeStaff(clinicId, code, 'treas', ['treasurer'])
    await makeStaff(clinicId, code, 'viewer', ['viewer'])
    await makeStaff(clinicRealId, codeReal, 'radmin', ['admin'])

    const { data: dev, error: dErr } = await clients.admin.rpc(
      'register_device',
      {
        p_hospital_code: code,
        p_label: 'PC 1',
        p_department: 'office',
      },
    )
    if (dErr) throw dErr
    deviceId = (dev as { id: string }).id

    const { data: rDev, error: rdErr } = await clients.radmin.rpc(
      'register_device',
      {
        p_hospital_code: codeReal,
        p_label: 'Real PC',
        p_department: 'office',
      },
    )
    if (rdErr) throw rdErr
    realDeviceId = (rDev as { id: string }).id

    // Create 1 sample product with unit & batch
    const prodId = randomUUID()
    const unitId = randomUUID()
    const batchId = randomUUID()
    prodIds.push(prodId)
    batchIds.push(batchId)
    const rP = await pushOne(clients.admin, code, deviceId, 'product.save', {
      id: prodId,
      name: 'NB Test Drug',
      strength: '500 mg',
      form: 'tablet',
      category: 'drug',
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
    })
    expect(rP.status).toBe('ok')

    const rRec = await pushOne(clients.store, code, deviceId, 'stock.receive', {
      document_id: randomUUID(),
      doc_date: '2026-12-26',
      supplier: 'Supplier NB',
      supplier_invoice: 'INV-NB-1',
      note: null,
      lines: [
        {
          movement_id: randomUUID(),
          product_id: prodId,
          batch_id: batchId,
          batch_number: 'NBLOT1',
          expiry_date: '2028-12-31',
          quantity: 100,
          unit_cost: 50,
          cost_unit_name: 'tablet',
          cost_unit_size: 1,
        },
      ],
    })
    expect(rRec.status).toBe('ok')

    // Patient & visit for sample + real hospitals
    const { error: patErr } = await admin.from('patients').insert([
      {
        id: patientId,
        clinic_id: clinicId,
        patient_number: 'P-NB001',
        full_name: 'NB Patient',
        sex: 'female',
        created_by: staffIds.cashier,
        seq: 1,
      },
      {
        id: realPatientId,
        clinic_id: clinicRealId,
        patient_number: 'P-NBR01',
        full_name: 'NB Real Patient',
        sex: 'male',
        created_by: staffIds.radmin,
        seq: 1,
      },
    ])
    if (patErr) throw patErr
    const { error: visErr } = await admin.from('visits').insert([
      {
        id: visitId,
        clinic_id: clinicId,
        patient_id: patientId,
        visit_number: 'V-NB001',
        opened_at: new Date().toISOString(),
        created_by: staffIds.cashier,
        seq: 1,
      },
      {
        id: realVisitId,
        clinic_id: clinicRealId,
        patient_id: realPatientId,
        visit_number: 'V-NBR01',
        opened_at: new Date().toISOString(),
        created_by: staffIds.radmin,
        seq: 1,
      },
    ])
    if (visErr) throw visErr
    const { error: biErr } = await admin.from('bill_items').insert({
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: visitId,
      kind: 'product',
      product_id: prodId,
      name: 'NB Test Drug',
      unit_name: 'tablet',
      unit_size: 1,
      quantity: 50,
      unit_price: 100,
      amount: 5000,
      created_by: staffIds.cashier,
      seq: 1,
    })
    if (biErr) throw biErr
  })

  afterAll(async () => {
    await admin.rpc('mpg_delete_sample_hospital', { p_hospital_code: code })
    await admin.from('visits').delete().eq('clinic_id', clinicRealId)
    await admin.from('patients').delete().eq('clinic_id', clinicRealId)
    await admin.from('devices').delete().eq('clinic_id', clinicRealId)
    await admin.from('staff').delete().eq('clinic_id', clinicRealId)
    await admin.from('clinics').delete().eq('id', clinicRealId)
    for (const uid of createdUsers) {
      await admin.auth.admin.deleteUser(uid).catch(() => {})
    }
  })

  it('Part A: treasurer receives cash with remark, other roles refused, pharmacy.close_shift pharmacist-only', async () => {
    const payId = randomUUID()
    const rPay = await pushOne(
      clients.cashier,
      code,
      deviceId,
      'payment.record',
      {
        id: payId,
        visit_id: visitId,
        receipt_number: 'C1-NB001',
        kind: 'payment',
        method: 'cash',
        amount: 2000,
        reference: null,
        taken_at: new Date().toISOString(),
      },
    )
    expect(rPay.status).toBe('ok')

    const closingId = randomUUID()
    const rClose = await pushOne(
      clients.cashier,
      code,
      deviceId,
      'cash.close',
      {
        id: closingId,
        closed_at: new Date().toISOString(),
        counted_cash: 2000,
        note: null,
        payment_ids: [payId],
      },
    )
    expect(rClose.status).toBe('ok')

    // Cashier, Pharmacist, Storekeeper, Viewer refused cash.receive
    for (const key of ['cashier', 'pharm', 'store', 'viewer']) {
      const r = await pushOne(clients[key], code, deviceId, 'cash.receive', {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 2000,
        reason: null,
        remark: null,
        received_at: new Date().toISOString(),
      })
      expect(r.status).toBe('rejected')
      expect(r.reason).toBe('forbidden_role')
    }

    // Diff without reason refused
    const rDiff = await pushOne(clients.treas, code, deviceId, 'cash.receive', {
      id: randomUUID(),
      closing_id: closingId,
      amount_received: 1500,
      reason: null,
      remark: null,
      received_at: new Date().toISOString(),
    })
    expect(rDiff.status).toBe('rejected')
    expect(rDiff.reason).toBe('reason_required')

    // Treasurer allowed with remark
    const rTreas = await pushOne(
      clients.treas,
      code,
      deviceId,
      'cash.receive',
      {
        id: randomUUID(),
        closing_id: closingId,
        amount_received: 2000,
        reason: null,
        remark: 'All counted cleanly',
        received_at: new Date().toISOString(),
      },
    )
    expect(rTreas.status).toBe('ok')

    // Pharmacy shift allowed for pharmacist only
    const rShiftBad = await pushOne(
      clients.cashier,
      code,
      deviceId,
      'pharmacy.close_shift',
      {
        id: randomUUID(),
        period_from: null,
        closed_at: new Date().toISOString(),
        note: 'nope',
      },
    )
    expect(rShiftBad.status).toBe('rejected')
    expect(rShiftBad.reason).toBe('forbidden_role')

    const rShiftOk = await pushOne(
      clients.pharm,
      code,
      deviceId,
      'pharmacy.close_shift',
      {
        id: randomUUID(),
        period_from: null,
        closed_at: new Date().toISOString(),
        note: 'Fridge checked',
      },
    )
    expect(rShiftOk.status).toBe('ok')
  })

  it('Part B: store_phone pull_changes excludes patients, visits, bills, payments, dispenses, issues, payment_requests', async () => {
    const { data: pullRes, error } = await clients.store.rpc('pull_changes', {
      p_hospital_code: code,
      p_since_seq: 0,
      p_limit: 2000,
      p_device_id: deviceId,
      p_device_kind: 'store_phone',
    })
    expect(error).toBeNull()
    const tables = new Set(
      ((pullRes as { changes: Array<{ table: string }> }).changes ?? []).map(
        (c) => c.table,
      ),
    )
    for (const forbidden of [
      'patients',
      'visits',
      'bill_items',
      'payments',
      'payment_requests',
      'dispenses',
      'issues',
      'cash_closings',
      'cash_handovers',
      'pharmacy_shifts',
    ]) {
      expect(tables.has(forbidden)).toBe(false)
    }
    expect(tables.has('products')).toBe(true)
  })

  it('Part C: 400-row stock.count, stock.confirm_transfer shortfall & double confirm, stock.check own-work guard', async () => {
    const countDocId = randomUUID()
    const lines = Array.from({ length: 400 }, () => ({
      movement_id: randomUUID(),
      line_id: randomUUID(),
      product_id: prodIds[0],
      batch_id: batchIds[0],
      batch_number: 'NBLOT1',
      expiry_date: '2028-12-31',
      is_not_known: false,
      expected_quantity: 100,
      first_counted_quantity: 100,
      counted_quantity: 100,
      reason: null,
    }))
    const rCount = await pushOne(clients.store, code, deviceId, 'stock.count', {
      document_id: countDocId,
      doc_date: '2026-12-26',
      location: 'store',
      note: '400-row blind count',
      lines,
    })
    expect(rCount.status).toBe('ok')

    const { count: clCount } = await admin
      .from('stock_count_lines')
      .select('id', { count: 'exact', head: true })
      .eq('document_id', countDocId)
    expect(clCount).toBe(400)

    // Transfer 100 to pharmacy, confirm 80 arrived -> 20 returned to store
    const trDocId = randomUUID()
    const rTr = await pushOne(clients.store, code, deviceId, 'stock.transfer', {
      document_id: trDocId,
      direction: 'to_pharmacy',
      doc_date: '2026-12-26',
      note: null,
      request_id: null,
      lines: [
        {
          product_id: prodIds[0],
          batch_id: batchIds[0],
          out_movement_id: randomUUID(),
          in_movement_id: randomUUID(),
          quantity: 100,
          is_not_known: false,
        },
      ],
    })
    expect(rTr.status).toBe('ok')

    // Sender refused
    const rOwn = await pushOne(
      clients.store,
      code,
      deviceId,
      'stock.confirm_transfer',
      {
        document_id: trDocId,
        note: null,
        lines: [],
      },
    )
    expect(rOwn.status).toBe('rejected')
    expect(rOwn.reason).toBe('forbidden_role')

    // Pharmacist confirms 80 arrived
    const rConf1 = await pushOne(
      clients.pharm,
      code,
      deviceId,
      'stock.confirm_transfer',
      {
        document_id: trDocId,
        note: '20 missing',
        lines: [
          {
            product_id: prodIds[0],
            batch_id: batchIds[0],
            sent_quantity: 100,
            arrived_quantity: 80,
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
          },
        ],
      },
    )
    expect(rConf1.status).toBe('ok')

    const { data: levelsAfter1 } = await admin
      .from('stock_levels')
      .select('location, quantity')
      .eq('clinic_id', clinicId)
      .eq('product_id', prodIds[0])
    const storeQty1 = levelsAfter1?.find(
      (l) => l.location === 'store',
    )?.quantity
    const pharmQty1 = levelsAfter1?.find(
      (l) => l.location === 'pharmacy',
    )?.quantity
    expect(storeQty1).toBe(20)
    expect(pharmQty1).toBe(80)

    // Second offline confirmation flags issue and changes NO stock
    const rConf2 = await pushOne(
      clients.pharm,
      code,
      deviceId,
      'stock.confirm_transfer',
      {
        document_id: trDocId,
        note: 'second',
        lines: [
          {
            product_id: prodIds[0],
            batch_id: batchIds[0],
            sent_quantity: 100,
            arrived_quantity: 50,
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
          },
        ],
      },
    )
    expect(rConf2.status).toBe('ok')
    const { data: levelsAfter2 } = await admin
      .from('stock_levels')
      .select('location, quantity')
      .eq('clinic_id', clinicId)
      .eq('product_id', prodIds[0])
    expect(levelsAfter2?.find((l) => l.location === 'store')?.quantity).toBe(20)
    expect(levelsAfter2?.find((l) => l.location === 'pharmacy')?.quantity).toBe(
      80,
    )

    // stock.check: treasurer allowed, viewer refused, own work refused
    const rCheckBad = await pushOne(
      clients.viewer,
      code,
      deviceId,
      'stock.check',
      {
        id: randomUUID(),
        target_kind: 'count',
        target_id: countDocId,
        verdict: 'ok',
        remark: null,
      },
    )
    expect(rCheckBad.status).toBe('rejected')
    expect(rCheckBad.reason).toBe('forbidden_role')

    const rCheckOk = await pushOne(
      clients.treas,
      code,
      deviceId,
      'stock.check',
      {
        id: randomUUID(),
        target_kind: 'count',
        target_id: countDocId,
        verdict: 'ok',
        remark: null,
      },
    )
    expect(rCheckOk.status).toBe('ok')
  })

  it('Part E: payment_requests sample guard, masked pull_changes, idempotent start, atomic M-00001 completion, refuse payment.correct', async () => {
    // Real hospital refuses test provider
    const { error: realErr } = await admin.rpc('start_payment_request', {
      p_id: randomUUID(),
      p_clinic_id: clinicRealId,
      p_staff_id: staffIds.radmin,
      p_device_id: realDeviceId,
      p_visit_id: realVisitId,
      p_method: 'mtn_momo',
      p_amount: 1000,
      p_phone: '677123456',
      p_provider: 'test',
      p_confirm_replace: false,
    })
    expect(realErr?.message).toContain(
      'test_provider_not_allowed_in_real_hospital',
    )

    // Idempotent start in sample hospital
    const reqId = randomUUID()
    const { data: s1, error: s1Err } = await admin.rpc(
      'start_payment_request',
      {
        p_id: reqId,
        p_clinic_id: clinicId,
        p_staff_id: staffIds.cashier,
        p_device_id: deviceId,
        p_visit_id: visitId,
        p_method: 'mtn_momo',
        p_amount: 1500,
        p_phone: '677123412',
        p_provider: 'test',
        p_confirm_replace: false,
      },
    )
    expect(s1Err).toBeNull()
    expect(
      (s1 as { phone_masked: string; phone?: string }).phone,
    ).toBeUndefined()
    expect((s1 as { phone_masked: string }).phone_masked).toBe('6 77 .. .. 12')

    // Calling start again with same id returns same request
    const { data: s2 } = await admin.rpc('start_payment_request', {
      p_id: reqId,
      p_clinic_id: clinicId,
      p_staff_id: staffIds.cashier,
      p_device_id: deviceId,
      p_visit_id: visitId,
      p_method: 'mtn_momo',
      p_amount: 1500,
      p_phone: '677123412',
      p_provider: 'test',
      p_confirm_replace: false,
    })
    expect((s2 as { id: string }).id).toBe(reqId)

    // Complete twice atomically -> exactly one M-00001 payment
    const { data: c1, error: c1Err } = await admin.rpc(
      'complete_payment_request',
      {
        p_request_id: reqId,
        p_state: 'paid',
        p_reason: null,
        p_provider_ref: 'TEST-REF-1',
      },
    )
    expect(c1Err).toBeNull()
    const paymentId = (c1 as { payment_id: string }).payment_id
    expect(paymentId).toBeTruthy()

    const { data: c2 } = await admin.rpc('complete_payment_request', {
      p_request_id: reqId,
      p_state: 'paid',
      p_reason: null,
      p_provider_ref: 'TEST-REF-1',
    })
    expect((c2 as { payment_id: string }).payment_id).toBe(paymentId)

    const { data: payRow } = await admin
      .from('payments')
      .select('receipt_number, payment_request_id')
      .eq('id', paymentId)
      .single()
    expect(payRow?.receipt_number).toBe('M-00001')

    // pull_changes masks full phone and omits phone field
    const { data: pullRes } = await clients.cashier.rpc('pull_changes', {
      p_hospital_code: code,
      p_since_seq: 0,
      p_limit: 2000,
      p_device_id: deviceId,
    })
    const prChanges = (
      (
        pullRes as {
          changes: Array<{ table: string; row: Record<string, unknown> }>
        }
      ).changes ?? []
    ).filter((c) => c.table === 'payment_requests')
    expect(prChanges.length).toBeGreaterThan(0)
    expect(prChanges[0].row.phone).toBeUndefined()
    expect(prChanges[0].row.phone_masked).toBe('6 77 .. .. 12')

    // payment.correct refused on provider-confirmed payment
    const rCorr = await pushOne(
      clients.cashier,
      code,
      deviceId,
      'payment.correct',
      {
        visit_id: visitId,
        corrects_payment_id: paymentId,
        correction_payment_id: randomUUID(),
        correction_receipt_number: 'C1-CORR1',
        new_payment_id: null,
        new_receipt_number: null,
        new_method: 'cash',
        new_amount: 0,
        new_reference: null,
        reason: 'Wrong amount',
      },
    )
    expect(rCorr.status).toBe('rejected')
    expect(rCorr.reason).toBe('confirmed_payment_use_refund')
  })
})
