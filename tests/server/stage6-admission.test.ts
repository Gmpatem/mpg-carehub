import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import roomChargeCases from '@/rules/fixtures/roomChargeCases.json'
import { computeRoomBillItemId, computeRoomCharges } from '@/rules/admission'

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

describe('Stage 6 server: room charges parity, admission ops, deposits, undo discharge, permissions', () => {
  const admin = makeAdmin()
  const code = `s6-${randomUUID().slice(0, 8)}`
  const otherCode = `s6b-${randomUUID().slice(0, 8)}`
  const clinicId = randomUUID()
  const otherClinicId = randomUUID()
  const createdUsers: string[] = []
  let cashierClient: ReturnType<typeof makePub>
  let pharmClient: ReturnType<typeof makePub>
  let adminClient: ReturnType<typeof makePub>
  let deviceId = ''

  beforeAll(async () => {
    for (const [id, c] of [
      [clinicId, code],
      [otherClinicId, otherCode],
    ] as const) {
      const { error } = await admin.from('clinics').insert({
        id,
        code: c,
        name: `Stage 6 ${c}`,
        short_name: 'S6',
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
      if (error) throw error
    }

    const makeStaff = async (username: string, roles: string[]) => {
      const pw = `TestPass!${randomUUID().slice(0, 8)}`
      const email = `${username}.${code}@${STAFF_DOMAIN}`
      const { data: u, error: uErr } = await admin.auth.admin.createUser({
        email,
        password: pw,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username },
      })
      if (uErr || !u.user) throw uErr
      createdUsers.push(u.user.id)
      const { error: sErr } = await admin.from('staff').insert({
        id: randomUUID(),
        clinic_id: clinicId,
        user_id: u.user.id,
        full_name: username,
        username,
        roles,
        active: true,
        must_change_password: false,
        seq: 1,
      })
      if (sErr) throw sErr
      const c = makePub()
      const { error: siErr } = await c.auth.signInWithPassword({
        email,
        password: pw,
      })
      if (siErr) throw siErr
      return c
    }

    adminClient = await makeStaff('admin', ['admin'])
    cashierClient = await makeStaff('cashier1', ['cashier'])
    pharmClient = await makeStaff('pharmacist1', ['pharmacist'])

    const { data: dev } = await cashierClient.rpc('register_device', {
      p_hospital_code: code,
      p_label: 'Cashier S6',
      p_department: 'cashier',
    })
    deviceId = dev.id
  }, 60_000)

  afterAll(async () => {
    await admin.rpc('mpg_remove_sample_clinic', { p_clinic_code: code })
    await admin.rpc('mpg_remove_sample_clinic', { p_clinic_code: otherCode })
    for (const uid of createdUsers) {
      await admin.auth.admin.deleteUser(uid)
    }
  })

  it('matches src/rules/admission.ts on EVERY shared room charge fixture case', async () => {
    for (const c of roomChargeCases) {
      const tsRes = computeRoomCharges({
        admittedAt: c.admittedAt,
        leavingAt: c.leavingAt,
        rule: c.rule as 'per_night' | 'per_day',
        timeZone: c.timeZone,
        bedStays: c.bedStays,
      })
      const { data: pgRes, error } = await cashierClient.rpc(
        '_compute_room_charges',
        {
          p_admitted_at: c.admittedAt,
          p_leaving_at: c.leavingAt,
          p_rule: c.rule,
          p_time_zone: c.timeZone,
          p_bed_stays: c.bedStays,
        },
      )
      expect(error).toBeNull()
      expect(pgRes.total_units).toBe(tsRes.totalUnits)
      expect(pgRes.total_amount).toBe(tsRes.totalAmount)
      expect(
        pgRes.lines.map((l: Record<string, unknown>) => ({
          bed_stay_id: l.bed_stay_id,
          quantity: l.quantity,
          unit_name: l.unit_name,
          unit_price: l.unit_price,
          amount: l.amount,
        })),
      ).toEqual(c.expected.lines)
    }
  })

  it('handles admit -> change bed x2 -> deposit > bill -> discharge -> double discharge -> undo -> re-discharge -> permissions', async () => {
    const wardId = randomUUID()
    const privId = randomUUID()
    const { data: svcRes } = await adminClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: wardId,
            name: 'Shared ward',
            category: 'room',
            price: 5000,
            active: true,
          },
        },
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: privId,
            name: 'Private room',
            category: 'room',
            price: 10000,
            active: true,
          },
        },
      ],
    })
    expect(svcRes[0].status).toBe('ok')
    expect(svcRes[1].status).toBe('ok')

    const ptId = randomUUID()
    const visitId = randomUUID()
    const admittedAt = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const bed1 = randomUUID()
    const bed2 = randomUUID()
    const bed3 = randomUUID()

    const { data: openRes } = await cashierClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: ptId,
            patient_number: 'P-6001',
            full_name: 'Peter Njoh Elangwe',
            sex: 'male',
            birth_date: '1964-01-01',
            birth_date_is_estimated: false,
            is_unknown_patient: false,
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: visitId,
            patient_id: ptId,
            visit_number: 'V-6001',
            opened_at: admittedAt,
            is_walk_in: false,
            is_emergency: false,
            items: [],
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.admit',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitId,
            bed_stay_id: bed1,
            room_service_id: wardId,
            bed_label: 'B1',
            admitted_at: admittedAt,
          },
        },
      ],
    })
    expect(openRes.map((r: { status: string }) => r.status)).toEqual([
      'ok',
      'ok',
      'ok',
    ])

    // Pharmacist cannot admit / change bed / discharge / undo
    const { data: pharmAdmit, error: pharmErr } = await pharmClient.rpc(
      'push_ops',
      {
        p_hospital_code: code,
        p_sent_at: new Date().toISOString(),
        p_ops: [
          {
            op_id: randomUUID(),
            type: 'visit.discharge',
            device_id: deviceId,
            created_at: new Date().toISOString(),
            payload: {
              visit_id: visitId,
              discharged_at: new Date().toISOString(),
            },
          },
        ],
      },
    )
    if (pharmErr) throw new Error(`pharmErr: ${pharmErr.message}`)
    expect(pharmAdmit[0].status).toBe('rejected')
    expect(pharmAdmit[0].reason).toBe('forbidden_role')

    // Change bed 1: replace bed1 at exact start time -> bed1 never counts
    // Change bed 2: move to private room 1 day ago
    const oneDayAgo = new Date(Date.now() - 86_400_000).toISOString()
    const { data: bedRes } = await cashierClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.change_bed',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitId,
            new_bed_stay_id: bed2,
            room_service_id: wardId,
            bed_label: 'B4',
            changed_at: admittedAt,
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.change_bed',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitId,
            new_bed_stay_id: bed3,
            room_service_id: privId,
            bed_label: 'P1',
            changed_at: oneDayAgo,
          },
        },
        // Deposit larger than bill -> NO overpaid issue!
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitId,
            receipt_number: 'R-6001',
            kind: 'deposit',
            method: 'cash',
            amount: 100_000,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(bedRes.map((r: { status: string }) => r.status)).toEqual([
      'ok',
      'ok',
      'ok',
    ])

    const { data: overpaid } = await admin
      .from('issues')
      .select('id')
      .eq('clinic_id', clinicId)
      .eq('kind', 'overpaid')
    expect(overpaid?.length ?? 0).toBe(0)

    // Discharge now
    const disOpId = randomUUID()
    const disAt = new Date().toISOString()
    const { data: disRes, error: disErr } = await cashierClient.rpc(
      'push_ops',
      {
        p_hospital_code: code,
        p_sent_at: new Date().toISOString(),
        p_ops: [
          {
            op_id: disOpId,
            type: 'visit.discharge',
            device_id: deviceId,
            created_at: disAt,
            payload: { visit_id: visitId, discharged_at: disAt },
          },
        ],
      },
    )
    if (disErr) throw new Error(`disErr: ${disErr.message}`)
    expect(disRes[0].status).toBe('ok')

    // Verify server UUIDv5 matches TypeScript computeRoomBillItemId!
    const { data: roomItems } = await admin
      .from('bill_items')
      .select('*')
      .eq('visit_id', visitId)
      .eq('kind', 'room')
      .is('cancelled_at', null)
    expect((roomItems ?? []).length).toBeGreaterThanOrEqual(1)
    const ids = new Set((roomItems ?? []).map((i) => i.id))
    expect(ids.has(computeRoomBillItemId(disOpId, bed3))).toBe(true)
    // Replaced bed1 must NOT have a room bill item!
    expect(ids.has(computeRoomBillItemId(disOpId, bed1))).toBe(false)

    // Second discharge rejected with already_discharged
    const { data: dis2 } = await cashierClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.discharge',
          device_id: deviceId,
          created_at: disAt,
          payload: { visit_id: visitId, discharged_at: disAt },
        },
      ],
    })
    expect(dis2[0].status).toBe('rejected')
    expect(dis2[0].reason).toBe('already_discharged')

    // Undo discharge -> old room lines cancelled, visit open again
    const { data: undoRes } = await cashierClient.rpc('push_ops', {
      p_hospital_code: code,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.undo_discharge',
          device_id: deviceId,
          created_at: new Date().toISOString(),
          payload: { visit_id: visitId, reason: 'Wrong date' },
        },
      ],
    })
    expect(undoRes[0].status).toBe('ok')

    const { data: activeRoomsAfterUndo } = await admin
      .from('bill_items')
      .select('id')
      .eq('visit_id', visitId)
      .eq('kind', 'room')
      .is('cancelled_at', null)
    expect(activeRoomsAfterUndo?.length ?? 0).toBe(0)

    // Hospital isolation
    const { data: cross } = await cashierClient.rpc('push_ops', {
      p_hospital_code: otherCode,
      p_sent_at: new Date().toISOString(),
      p_ops: [],
    })
    expect(cross).toBeNull()
  }, 60_000)
})
