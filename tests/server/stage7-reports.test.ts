import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'
import {
  computeDayMoneyReport,
  computeDebtsReport,
  computeMonthMoneyReport,
  computeNotClosedYetRows,
  computeStockReportSummary,
  dateKeyFromIso,
  monthKeyFromDateKey,
  type ReportBillItemInput,
  type ReportPaymentInput,
} from '@/rules/reports'
import { seedFilledSampleHospital } from '../../scripts/lib/seed-sample-hospital.mjs'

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

describe('Stage 7 server: 6-week sample hospital, report figures cross-check, activity log, issue.resolve, permissions', () => {
  const admin = makeAdmin()
  const codeA = `s7-${randomUUID().slice(0, 8)}`
  const codeB = `s7b-${randomUUID().slice(0, 8)}`
  const clinicAId = randomUUID()
  const clinicBId = randomUUID()
  const createdUsers: string[] = []
  const creds: Record<string, string> = {
    admin: 'TestPass123!',
    cashier1: 'TestPass123!',
    cashier2: 'TestPass123!',
    pharmacist1: 'TestPass123!',
    store1: 'TestPass123!',
    viewer1: 'TestPass123!',
    both1: 'TestPass123!',
  }
  let adminClient: ReturnType<typeof makePub>
  let viewerClient: ReturnType<typeof makePub>
  let cashierClient: ReturnType<typeof makePub>
  let pharmClient: ReturnType<typeof makePub>
  let storeClient: ReturnType<typeof makePub>
  let adminBClient: ReturnType<typeof makePub>
  let deviceIdA = ''
  let seedSummary: {
    patients: number
    visits: number
    services: number
    drugs: number
    paymentsClosed: number
  } | null = null

  beforeAll(async () => {
    for (const [id, c, isSample] of [
      [clinicAId, codeA, true],
      [clinicBId, codeB, false],
    ] as const) {
      const { error } = await admin.from('clinics').insert({
        id,
        code: c,
        name: `Stage 7 ${c}`,
        short_name: 'S7',
        is_sample: isSample,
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
      if (error) throw error
    }

    const mkUser = async (
      cId: string,
      cCode: string,
      username: string,
      fullName: string,
      roles: string[],
    ) => {
      const email = `${username}.${cCode}@${STAFF_DOMAIN}`
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: creds[username] ?? 'TestPass123!',
        email_confirm: true,
      })
      if (error || !data.user) throw error ?? new Error('createUser failed')
      createdUsers.push(data.user.id)
      const { error: sErr } = await admin.from('staff').insert({
        id: randomUUID(),
        clinic_id: cId,
        user_id: data.user.id,
        username,
        full_name: fullName,
        roles,
        active: true,
        must_change_password: false,
        seq: 1,
      })
      if (sErr) throw sErr
      return email
    }

    const emailsA: Record<string, string> = {}
    emailsA.admin = await mkUser(clinicAId, codeA, 'admin', 'Helen Mbua', [
      'admin',
    ])
    emailsA.cashier1 = await mkUser(clinicAId, codeA, 'cashier1', 'Grace Ndi', [
      'cashier',
    ])
    emailsA.cashier2 = await mkUser(
      clinicAId,
      codeA,
      'cashier2',
      'Daniel Fon',
      ['cashier'],
    )
    emailsA.pharmacist1 = await mkUser(
      clinicAId,
      codeA,
      'pharmacist1',
      'Joseph Tabi',
      ['pharmacist'],
    )
    emailsA.store1 = await mkUser(clinicAId, codeA, 'store1', 'Ruth Ndive', [
      'storekeeper',
    ])
    emailsA.viewer1 = await mkUser(
      clinicAId,
      codeA,
      'viewer1',
      'Dr. Paul Enow',
      ['viewer'],
    )
    emailsA.both1 = await mkUser(clinicAId, codeA, 'both1', 'Miriam Ngwane', [
      'cashier',
      'pharmacist',
    ])

    const emailAdminB = await mkUser(clinicBId, codeB, 'admin', 'Other Admin', [
      'admin',
    ])

    seedSummary = await seedFilledSampleHospital({
      adminClient: admin,
      createPublishableClient: makePub,
      config: { staffEmailDomain: STAFF_DOMAIN },
      hospitalCode: codeA,
      clinicId: clinicAId,
      credentialsByUsername: creds,
    })

    const signIn = async (email: string) => {
      const c = makePub()
      const { error } = await c.auth.signInWithPassword({
        email,
        password: 'TestPass123!',
      })
      if (error) throw error
      return c
    }

    adminClient = await signIn(emailsA.admin)
    viewerClient = await signIn(emailsA.viewer1)
    cashierClient = await signIn(emailsA.cashier1)
    pharmClient = await signIn(emailsA.pharmacist1)
    storeClient = await signIn(emailsA.store1)
    adminBClient = await signIn(emailAdminB)

    const { data: dev } = await adminClient.rpc('register_device', {
      p_hospital_code: codeA,
      p_label: 'Office 1',
      p_department: 'office',
    })
    deviceIdA = dev.id
  }, 120_000)

  afterAll(async () => {
    for (const cId of [clinicAId, clinicBId]) {
      await admin.from('clinics').delete().eq('id', cId)
    }
    for (const uid of createdUsers) {
      await admin.auth.admin.deleteUser(uid)
    }
  })

  it('refuses to seed a non-sample hospital and creates expected 6-week volume & issues', async () => {
    expect(seedSummary?.patients).toBe(150)
    expect(seedSummary?.visits).toBeGreaterThanOrEqual(400)
    expect(seedSummary?.drugs).toBeGreaterThanOrEqual(55)

    await expect(
      seedFilledSampleHospital({
        adminClient: admin,
        createPublishableClient: makePub,
        config: { staffEmailDomain: STAFF_DOMAIN },
        hospitalCode: codeB,
        clinicId: clinicBId,
        credentialsByUsername: creds,
      }),
    ).rejects.toThrow(/non-sample/i)

    const { data: issues } = await admin
      .from('issues')
      .select('id, kind, resolved_at')
      .eq('clinic_id', clinicAId)
    expect((issues ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('cross-checks Overview, Money (day & month), Debts, Closings, and Stock against server tables', async () => {
    const tz = 'Africa/Douala'
    const todayKey = dateKeyFromIso(new Date().toISOString(), tz)!
    const monthKey = monthKeyFromDateKey(todayKey)

    const [
      { data: billItems },
      { data: payments },
      { data: visits },
      { data: services },
      { data: bedStays },
      { data: products },
      { data: batches },
      { data: levels },
      { data: movements },
      { data: closings },
    ] = await Promise.all([
      admin.from('bill_items').select('*').eq('clinic_id', clinicAId),
      admin.from('payments').select('*').eq('clinic_id', clinicAId),
      admin.from('visits').select('*').eq('clinic_id', clinicAId),
      admin.from('services').select('*').eq('clinic_id', clinicAId),
      admin.from('bed_stays').select('*').eq('clinic_id', clinicAId),
      admin.from('products').select('*').eq('clinic_id', clinicAId),
      admin.from('batches').select('*').eq('clinic_id', clinicAId),
      admin.from('stock_levels').select('*').eq('clinic_id', clinicAId),
      admin.from('stock_movements').select('*').eq('clinic_id', clinicAId),
      admin.from('cash_closings').select('*').eq('clinic_id', clinicAId),
    ])

    const svcCat = new Map((services ?? []).map((s) => [s.id, s.category]))
    const svcName = new Map((services ?? []).map((s) => [s.id, s.name]))
    const dischargedById = new Map(
      (visits ?? []).map((v) => [v.id, v.discharged_at]),
    )

    // 1. Money report: month == sum of days, and matches direct server sum
    const monthRep = computeMonthMoneyReport({
      monthKey,
      billItems: (billItems ?? []) as ReportBillItemInput[],
      payments: (payments ?? []) as ReportPaymentInput[],
      serviceCategoryById: svcCat,
      visitDischargedAtById: dischargedById,
      timeZone: tz,
    })
    expect(monthRep.billed).toBe(
      monthRep.days.reduce((s, d) => s + d.billed, 0),
    )
    expect(monthRep.received).toBe(
      monthRep.days.reduce((s, d) => s + d.received, 0),
    )
    expect(monthRep.refunds).toBe(
      monthRep.days.reduce((s, d) => s + d.refunds, 0),
    )

    const sqlMonthReceived = (payments ?? [])
      .filter(
        (p) =>
          p.kind !== 'refund' &&
          dateKeyFromIso(p.taken_at, tz)?.startsWith(monthKey),
      )
      .reduce((s, p) => s + Number(p.amount), 0)
    const sqlMonthRefunds = (payments ?? [])
      .filter(
        (p) =>
          p.kind === 'refund' &&
          dateKeyFromIso(p.taken_at, tz)?.startsWith(monthKey),
      )
      .reduce((s, p) => s + Math.abs(Number(p.amount)), 0)
    expect(monthRep.received).toBe(sqlMonthReceived)
    expect(monthRep.refunds).toBe(sqlMonthRefunds)

    const dayRep = computeDayMoneyReport({
      dayKey: todayKey,
      billItems: (billItems ?? []) as ReportBillItemInput[],
      payments: (payments ?? []) as ReportPaymentInput[],
      serviceCategoryById: svcCat,
      visitDischargedAtById: dischargedById,
      timeZone: tz,
    })
    const sqlTodayReceived = (payments ?? [])
      .filter(
        (p) =>
          p.kind !== 'refund' && dateKeyFromIso(p.taken_at, tz) === todayKey,
      )
      .reduce((s, p) => s + Number(p.amount), 0)
    expect(dayRep.received).toBe(sqlTodayReceived)

    // 2. Debts: match independent sum of positive visit balances (incl. live room)
    const nowIso = new Date().toISOString()
    const totalByVisit = new Map<string, number>()
    for (const it of billItems ?? []) {
      if (it.cancelled_at !== null || it.amount === null) continue
      totalByVisit.set(
        it.visit_id,
        (totalByVisit.get(it.visit_id) ?? 0) + Number(it.amount),
      )
    }
    const paidByVisit = new Map<string, number>()
    for (const p of payments ?? []) {
      paidByVisit.set(
        p.visit_id,
        (paidByVisit.get(p.visit_id) ?? 0) + Number(p.amount),
      )
    }
    const debtInputs = (visits ?? []).map((v) => {
      const isAdmitted = v.admitted_at !== null && v.discharged_at === null
      let roomSoFar = 0
      if (isAdmitted) {
        const stays = (bedStays ?? []).filter((b) => b.visit_id === v.id)
        roomSoFar = computeRoomCharges({
          admittedAt: v.admitted_at,
          leavingAt: nowIso,
          rule: (v.room_charge_rule ?? 'per_night') as RoomChargeRule,
          timeZone: tz,
          bedStays: stays.map((s) => ({
            ...s,
            room_name: svcName.get(s.room_service_id) ?? 'Room',
          })),
        }).totalAmount
      }
      return {
        visit_id: v.id,
        visit_number: v.visit_number,
        patient_id: v.patient_id,
        buyer_name: v.buyer_name,
        opened_at: v.opened_at,
        is_admitted: isAdmitted,
        total: totalByVisit.get(v.id) ?? 0,
        room_so_far: roomSoFar,
        paid: paidByVisit.get(v.id) ?? 0,
      }
    })
    const debts = computeDebtsReport({
      visits: debtInputs,
      todayDateKey: todayKey,
      timeZone: tz,
    })
    const directOwed = debtInputs.reduce(
      (s, v) => s + Math.max(0, v.total + v.room_so_far - v.paid),
      0,
    )
    expect(debts.totalOwed).toBe(directOwed)
    expect(debtInputs.filter((v) => v.is_admitted).length).toBe(4)
    expect(debts.admittedCount).toBe(
      debtInputs.filter(
        (v) => v.is_admitted && v.total + v.room_so_far - v.paid > 0,
      ).length,
    )

    // 3. Closings: 2 closings with non-zero difference, and not-closed-yet matches open payments
    const diffClosings = (closings ?? []).filter(
      (c) => Number(c.difference) !== 0,
    )
    expect(diffClosings.length).toBeGreaterThanOrEqual(2)
    const openRows = computeNotClosedYetRows(
      (payments ?? []).map((p) => ({
        id: p.id,
        kind: p.kind,
        method: p.method,
        amount: Number(p.amount),
        corrects_payment_id: p.corrects_payment_id,
        closing_id: p.closing_id,
        created_by: p.created_by,
        device_id: p.device_id,
        taken_at: p.taken_at,
      })),
      ['cash', 'mtn_momo', 'orange_money'],
    )
    const sqlOpenCash = (payments ?? [])
      .filter((p) => p.closing_id === null && p.method === 'cash')
      .reduce((s, p) => s + Number(p.amount), 0)
    expect(openRows.reduce((s, r) => s + r.expectedCash, 0)).toBe(sqlOpenCash)

    // 4. Stock value matches direct unrounded sum rounded once at end
    const batchMap = new Map((batches ?? []).map((b) => [b.id, b]))
    const directStockValue = Math.round(
      (levels ?? []).reduce((s, lv) => {
        if (lv.quantity <= 0) return s
        const b = batchMap.get(lv.batch_id)
        if (
          !b ||
          b.unit_cost === null ||
          !b.cost_unit_size ||
          b.cost_unit_size <= 0
        ) {
          return s
        }
        return (
          s +
          (Number(lv.quantity) * Number(b.unit_cost)) / Number(b.cost_unit_size)
        )
      }, 0),
    )
    const stockRep = computeStockReportSummary({
      products: products ?? [],
      batches: batches ?? [],
      levels: levels ?? [],
      countMovements: (movements ?? [])
        .filter((m) => m.kind === 'count')
        .map((m) => ({
          id: m.id,
          product_id: m.product_id,
          document_id: m.document_id,
          quantity: Number(m.quantity),
          created_by: m.created_by,
          created_at: m.created_at,
          doc_date: m.created_at.slice(0, 10),
        })),
      removedMovements: (movements ?? [])
        .filter((m) => m.kind === 'removed')
        .map((m) => ({
          id: m.id,
          product_id: m.product_id,
          batch_id: m.batch_id,
          quantity: Number(m.quantity),
          reason: m.reason,
        })),
      todayIsoDate: todayKey,
    })
    expect(stockRep.stockValue).toBe(directStockValue)
    expect(stockRep.outOfStockCount).toBeGreaterThanOrEqual(1)
    expect(stockRep.lowCount).toBeGreaterThanOrEqual(1)
    expect(stockRep.expiringCount).toBeGreaterThanOrEqual(1)
    expect(stockRep.expiredProductCount).toBeGreaterThanOrEqual(1)
    expect(stockRep.unknownCostCount).toBeGreaterThanOrEqual(1)
  })

  it('enforces activity log permissions, hospital isolation, sanitized output, and Admin-only issue.resolve', async () => {
    // Denied roles for activity log
    for (const denied of [cashierClient, pharmClient, storeClient]) {
      const { error } = await denied.rpc('read_activity_log', {
        p_hospital_code: codeA,
        p_limit: 10,
      })
      expect(error).not.toBeNull()
      expect(error?.message).toContain('forbidden_role')
    }

    // Viewer & Admin can read activity log
    const { data: logPage, error: vErr } = await viewerClient.rpc(
      'read_activity_log',
      { p_hospital_code: codeA, p_limit: 10 },
    )
    expect(vErr).toBeNull()
    expect(Array.isArray(logPage.rows)).toBe(true)
    expect(logPage.rows.length).toBe(10)
    expect(logPage.has_more).toBe(true)
    // Never leak raw content or passwords
    const serialized = JSON.stringify(logPage)
    expect(serialized).not.toContain('password')
    expect(serialized).not.toContain('TestPass123')
    expect(logPage.rows[0].content).toBeUndefined()

    // Pagination moves forward without duplicates
    const last = logPage.rows[logPage.rows.length - 1]
    const { data: page2, error: p2Err } = await viewerClient.rpc(
      'read_activity_log',
      {
        p_hospital_code: codeA,
        p_before_time: last.device_time,
        p_before_id: last.id,
        p_limit: 10,
      },
    )
    expect(p2Err).toBeNull()
    const ids1 = new Set(logPage.rows.map((r: { id: string }) => r.id))
    for (const r of page2.rows as { id: string }[]) {
      expect(ids1.has(r.id)).toBe(false)
    }

    // Hospital B cannot read Hospital A's activity log
    const { error: isoErr } = await adminBClient.rpc('read_activity_log', {
      p_hospital_code: codeA,
      p_limit: 10,
    })
    expect(isoErr).not.toBeNull()

    // issue.resolve: Viewer refused, Admin allowed (checked -> reopen)
    const { data: issues } = await admin
      .from('issues')
      .select('id')
      .eq('clinic_id', clinicAId)
      .limit(1)
    const issueId = issues![0]!.id

    const { data: viewerRes } = await viewerClient.rpc('push_ops', {
      p_hospital_code: codeA,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'issue.resolve',
          device_id: deviceIdA,
          created_at: new Date().toISOString(),
          payload: { issue_id: issueId, resolved: true },
        },
      ],
    })
    expect(viewerRes[0].status).toBe('rejected')
    expect(viewerRes[0].reason).toBe('forbidden_role')

    const { data: adminRes } = await adminClient.rpc('push_ops', {
      p_hospital_code: codeA,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'issue.resolve',
          device_id: deviceIdA,
          created_at: new Date().toISOString(),
          payload: { issue_id: issueId, resolved: true },
        },
      ],
    })
    expect(adminRes[0].status).toBe('ok')

    const { data: checkedRow } = await admin
      .from('issues')
      .select('resolved_at')
      .eq('id', issueId)
      .single()
    expect(checkedRow?.resolved_at).not.toBeNull()
  })
})
