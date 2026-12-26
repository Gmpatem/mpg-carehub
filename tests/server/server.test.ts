import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALL_ACTIONS, ROLE_PERMISSIONS, ROLES } from '@/rules/permissions'
import { OP_REASONS } from '@/sync/ops/reasons'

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
  return {
    ...out,
    ...(Object.fromEntries(
      Object.entries(process.env).filter(([, v]) => typeof v === 'string'),
    ) as Record<string, string>),
  }
}

const envMap = loadScriptsEnv()
const SUPABASE_URL = (envMap.SUPABASE_URL || 'http://127.0.0.1:54321').replace(
  /\/+$/,
  '',
)
const PUBLISHABLE_KEY =
  envMap.VITE_SUPABASE_PUBLISHABLE_KEY || envMap.SUPABASE_PUBLISHABLE_KEY || ''
const SECRET_KEY = envMap.SUPABASE_SECRET_KEY || ''
const APP_URL = (envMap.APP_URL || 'http://localhost:4173').replace(/\/+$/, '')
const STAFF_EMAIL_DOMAIN = envMap.STAFF_EMAIL_DOMAIN || 'staff.mpgcarehub.local'

function makeAdminClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function makeAnonClient(): SupabaseClient {
  return createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function signInStaff(email: string, password: string) {
  const client = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  })
  if (error || !data.session) {
    throw new Error(`Sign-in failed for ${email}: ${error?.message}`)
  }
  return { client, token: data.session.access_token, userId: data.user.id }
}

async function unlockOwnPassword(
  hospitalCode: string,
  token: string,
  oldPassword: string,
  newPassword: string,
) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Hospital-Code': hospitalCode,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      action: 'set_own_password',
      old_password: oldPassword,
      new_password: newPassword,
    }),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`set_own_password failed (${res.status}): ${text}`)
  }
  return JSON.parse(text)
}

function buildTinySolidPng(width: number, height: number): Uint8Array {
  const rowSize = width + 1
  const raw = new Uint8Array(rowSize * height)
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0
    raw.fill(200, y * rowSize + 1, (y + 1) * rowSize)
  }

  const blocks: number[] = [0x78, 0x01]
  let offset = 0
  while (offset < raw.length) {
    const chunkLen = Math.min(65535, raw.length - offset)
    const isFinal = offset + chunkLen >= raw.length ? 1 : 0
    blocks.push(
      isFinal,
      chunkLen & 0xff,
      (chunkLen >> 8) & 0xff,
      ~chunkLen & 0xff,
      (~chunkLen >> 8) & 0xff,
    )
    for (let i = 0; i < chunkLen; i++) blocks.push(raw[offset + i])
    offset += chunkLen
  }

  let s1 = 1
  let s2 = 0
  for (let i = 0; i < raw.length; i++) {
    s1 = (s1 + raw[i]) % 65521
    s2 = (s2 + s1) % 65521
  }
  const adler = ((s2 << 16) | s1) >>> 0
  blocks.push(
    (adler >>> 24) & 0xff,
    (adler >>> 16) & 0xff,
    (adler >>> 8) & 0xff,
    adler & 0xff,
  )
  const zlibData = new Uint8Array(blocks)

  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff
    for (let i = 0; i < bytes.length; i++)
      c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }

  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length, false)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    view.setUint32(
      8 + data.length,
      crc32(out.subarray(4, 8 + data.length)),
      false,
    )
    return out
  }

  const ihdr = new Uint8Array(13)
  const iv = new DataView(ihdr.buffer)
  iv.setUint32(0, width, false)
  iv.setUint32(4, height, false)
  ihdr[8] = 8
  ihdr[9] = 0

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const c1 = chunk('IHDR', ihdr)
  const c2 = chunk('IDAT', zlibData)
  const c3 = chunk('IEND', new Uint8Array(0))
  const final = new Uint8Array(sig.length + c1.length + c2.length + c3.length)
  let pos = 0
  for (const part of [sig, c1, c2, c3]) {
    final.set(part, pos)
    pos += part.length
  }
  return final
}

describe('Live Supabase server, Edge Functions, Realtime, scripts, and scale benchmark', () => {
  const createdSampleCodes: string[] = []
  const runId = randomUUID().slice(0, 8)
  const clinicACode = `srv-a-${runId}`
  const clinicBCode = `srv-b-${runId}`
  let adminClient: SupabaseClient

  let clinicAId = ''
  let clinicADeviceId = ''
  let adminACreds = { email: '', password: '' }
  let adminBCreds = { email: '', password: '' }
  let cashierACreds = { email: '', password: '' }

  beforeAll(async () => {
    expect(PUBLISHABLE_KEY).toBeTruthy()
    expect(SECRET_KEY).toBeTruthy()
    adminClient = makeAdminClient()

    for (const [code, name, outTarget] of [
      [clinicACode, 'Server Test Hospital A', 'A'],
      [clinicBCode, 'Server Test Hospital B', 'B'],
    ] as const) {
      createdSampleCodes.push(code)
      const stdout = execFileSync(
        'node',
        [
          'scripts/create-hospital.mjs',
          '--sample',
          '--code',
          code,
          '--name',
          name,
          '--colour',
          outTarget === 'A' ? 'blue' : 'green',
        ],
        { encoding: 'utf8' },
      )
      const userMatch = stdout.match(/Admin username:\s*(.+)/)
      const passMatch = stdout.match(/One-time password \(shown once\):\s*(.+)/)
      if (!userMatch || !passMatch) {
        throw new Error(`Unexpected create-hospital output:\n${stdout}`)
      }
      const initialPassword = passMatch[1].trim()
      const email = `${userMatch[1].trim()}.${code}@${STAFF_EMAIL_DOMAIN}`
      const newPassword = `Ready${outTarget}#2026!`

      // Sign in as first Admin and change one-time password via set_own_password
      const s = await signInStaff(email, initialPassword)
      await unlockOwnPassword(code, s.token, initialPassword, newPassword)

      if (outTarget === 'A') adminACreds = { email, password: newPassword }
      else adminBCreds = { email, password: newPassword }
    }

    const { data: ca } = await adminClient
      .from('clinics')
      .select('id')
      .eq('code', clinicACode)
      .single()
    clinicAId = ca!.id

    // Register a device for clinic A as Admin
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const { data: devData, error: devErr } = await adminA.client.rpc(
      'register_device',
      {
        p_hospital_code: clinicACode,
        p_label: 'Server Test Device',
        p_department: 'cashier',
      },
    )
    expect(devErr).toBeNull()
    clinicADeviceId = devData.id

    // Create Cashier A (keeps must_change_password = true initially until unlocked in test!)
    const cashierOneTime = 'CashierTmp#2026'
    const res = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create',
        full_name: 'Cashier Test A',
        username: 'cashiera',
        password: cashierOneTime,
        roles: ['cashier'],
      }),
    })
    expect(res.status).toBe(201)
    cashierACreds = {
      email: `cashiera.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      password: cashierOneTime,
    }
  })

  afterAll(async () => {
    for (const code of createdSampleCodes) {
      try {
        execFileSync(
          'node',
          ['scripts/sample-hospital.mjs', '--mode', 'remove', '--code', code],
          { stdio: 'pipe' },
        )
      } catch {
        // Ignore cleanup errors for removed/failed test clinics
      }
    }
  })

  it('matches src/rules/permissions.ts against database roles and src/sync/ops/reasons.ts against push_ops', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const { data: dbRoles, error: rErr } = await adminA.client
      .from('roles')
      .select('code')
    expect(rErr).toBeNull()
    const { data: dbPerms, error: pErr } = await adminA.client
      .from('role_permissions')
      .select('role_code, action')
    expect(pErr).toBeNull()

    expect((dbRoles ?? []).map((r) => r.code).sort()).toEqual([...ROLES].sort())
    const dbActionSet = new Set((dbPerms ?? []).map((p) => p.action))
    for (const a of ALL_ACTIONS) {
      expect(dbActionSet.has(a)).toBe(true)
    }
    for (const role of ROLES) {
      const dbForRole = (dbPerms ?? [])
        .filter((p) => p.role_code === role)
        .map((p) => p.action)
        .sort()
      expect(dbForRole).toEqual([...ROLE_PERMISSIONS[role]].sort())
    }

    // Check every reason literal returned inside push_ops migrations belongs to OP_REASONS
    const migrationFiles = [
      '20261224000300_sync_and_ops.sql',
      '20261224000600_stage2b_op_set_aside_and_counter_bounds.sql',
      '20261225000100_stage3_server_additions.sql',
      '20261225000200_stage3_fixes.sql',
      '20261225000300_stage4_cashier.sql',
    ]
    const reasonSet = new Set<string>(OP_REASONS)
    for (const fileName of migrationFiles) {
      const fullPath = path.resolve('supabase/migrations', fileName)
      if (!existsSync(fullPath)) continue
      const syncSql = readFileSync(fullPath, 'utf8')
      const idx = syncSql.indexOf('create or replace function public.push_ops(')
      if (idx === -1) continue
      const pushOpsSql = syncSql.slice(idx)
      for (const m of pushOpsSql.matchAll(
        /'reason',\s*'([a-z_]+)'|v_reason\s*:=\s*'([a-z_]+)'/g,
      )) {
        const code = m[1] || m[2]
        expect(reasonSet.has(code)).toBe(true)
      }
    }
  })

  it('enforces must_change_password gate across DB reads/RPCs/staff-admin, clears via set_own_password, ends other sessions, and logs staff ops', async () => {
    // 1. Open TWO sessions for Cashier A while must_change_password = true
    const session1 = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const session2 = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )

    // Direct table read refused with password_change_required
    const directRead = await session1.client.from('patients').select('*')
    expect(directRead.error?.message).toContain('password_change_required')

    // RPCs refused with password_change_required
    const pullBlocked = await session1.client.rpc('pull_changes', {
      p_hospital_code: clinicACode,
      p_since_seq: 0,
      p_limit: 10,
    })
    expect(pullBlocked.error?.message).toContain('password_change_required')

    const pushBlocked = await session1.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [],
      p_sent_at: new Date().toISOString(),
    })
    expect(pushBlocked.error?.message).toContain('password_change_required')

    // Other staff-admin actions refused while must_change_password = true
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const tmpOneTime = 'SecondAdminTmp#1'
    const secondAdminRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          full_name: 'Second Admin',
          username: 'admin2',
          password: tmpOneTime,
          roles: ['admin'],
        }),
      },
    )
    expect(secondAdminRes.status).toBe(201)
    const secondAdminSession = await signInStaff(
      `admin2.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      tmpOneTime,
    )
    const blockedStaffAdmin = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secondAdminSession.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          full_name: 'Should Fail',
          username: 'shouldfail',
          password: 'ValidPassword123',
          roles: ['cashier'],
        }),
      },
    )
    expect(blockedStaffAdmin.status).toBe(403)
    const blockedBody = (await blockedStaffAdmin.json()) as { error: string }
    expect(blockedBody.error).toBe('password_change_required')

    // brand-files STILL allowed while must_change_password = true
    const brandForm = new FormData()
    brandForm.append(
      'icon192',
      new Blob([buildTinySolidPng(192, 192)], { type: 'image/png' }),
      '192.png',
    )
    brandForm.append(
      'icon512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      '512.png',
    )
    brandForm.append(
      'iconMaskable512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      'm.png',
    )
    const brandAllowed = await fetch(
      `${SUPABASE_URL}/functions/v1/brand-files`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secondAdminSession.token}`,
          'X-Hospital-Code': clinicACode,
        },
        body: brandForm,
      },
    )
    expect(brandAllowed.status).toBe(200)

    // 2. set_own_password rejects same password, short password, and wrong old password
    const samePwRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session1.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'set_own_password',
        old_password: cashierACreds.password,
        new_password: cashierACreds.password,
      }),
    })
    expect(samePwRes.status).toBe(400)

    const shortPwRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session1.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'set_own_password',
        old_password: cashierACreds.password,
        new_password: 'short',
      }),
    })
    expect(shortPwRes.status).toBe(400)

    // 3. Valid set_own_password clears flag, ends session2, and logs to ops (with no password)
    const newCashierPw = 'CashierFinal#2026!'
    await unlockOwnPassword(
      clinicACode,
      session1.token,
      cashierACreds.password,
      newCashierPw,
    )
    cashierACreds.password = newCashierPw

    const otherSessionRefresh = await session2.client.auth.refreshSession()
    expect(otherSessionRefresh.error).not.toBeNull()

    const { error: nowAllowedErr } = await session1.client
      .from('patients')
      .select('id')
    expect(nowAllowedErr).toBeNull()

    // Verify ops activity log entries exist for staff.create and staff.set_own_password with no password
    const { data: opsRows } = await adminA.client
      .from('ops')
      .select('type, staff_id, content')
      .eq('clinic_id', clinicAId)
      .in('type', ['staff.create', 'staff.set_own_password'])

    expect(opsRows?.some((r) => r.type === 'staff.create')).toBe(true)
    expect(opsRows?.some((r) => r.type === 'staff.set_own_password')).toBe(true)
    const opsText = JSON.stringify(opsRows)
    expect(opsText).not.toContain(newCashierPw)
    expect(opsText).not.toContain('CashierTmp#2026')
  })

  it('blocks public sign-up on GoTrue', async () => {
    const anon = makeAnonClient()
    const { error } = await anon.auth.signUp({
      email: `intruder.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      password: 'Password#1234',
    })
    expect(error).not.toBeNull()
  })

  it('enforces concurrent duplicate op idempotency and serializes 20 concurrent ops with clean page-by-page pull_changes', async () => {
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)

    const dupOpId = randomUUID()
    const dupPatientId = randomUUID()
    const dupOp = [
      {
        op_id: dupOpId,
        type: 'patient.create',
        device_id: clinicADeviceId,
        created_at: new Date().toISOString(),
        payload: {
          id: dupPatientId,
          patient_number: 'P-CONC-1',
          full_name: 'Concurrent Patient',
          sex: 'male',
        },
      },
    ]
    const sentAt = new Date().toISOString()
    const [r1, r2] = await Promise.all([
      cashierA.client.rpc('push_ops', {
        p_hospital_code: clinicACode,
        p_ops: dupOp,
        p_sent_at: sentAt,
      }),
      cashierA.client.rpc('push_ops', {
        p_hospital_code: clinicACode,
        p_ops: dupOp,
        p_sent_at: sentAt,
      }),
    ])
    expect(r1.error).toBeNull()
    expect(r2.error).toBeNull()
    expect(r1.data).toEqual(r2.data)
    expect(r1.data[0].status).toBe('ok')
    const baseSeq = Number(r1.data[0].seq)

    const { count: patCount } = await cashierA.client
      .from('patients')
      .select('*', { count: 'exact', head: true })
      .eq('id', dupPatientId)
    expect(patCount).toBe(1)

    const patientOps = Array.from({ length: 10 }, (_, idx) => ({
      op_id: randomUUID(),
      type: 'patient.create',
      device_id: clinicADeviceId,
      created_at: new Date().toISOString(),
      payload: {
        id: randomUUID(),
        patient_number: `P-RACE-${idx + 1}`,
        full_name: `Race Patient ${idx + 1}`,
        sex: idx % 2 === 0 ? 'female' : 'male',
      },
    }))
    const serviceOps = Array.from({ length: 10 }, (_, idx) => ({
      op_id: randomUUID(),
      type: 'service.save',
      device_id: clinicADeviceId,
      created_at: new Date().toISOString(),
      payload: {
        id: randomUUID(),
        name: `Race Service ${idx + 1}`,
        category: 'other',
        price: 1000 + idx * 100,
        active: true,
      },
    }))

    const seenRows = new Map<string, number>()
    let cursor = baseSeq
    let pulling = true

    const pullLoop = async () => {
      while (pulling) {
        const { data, error } = await cashierA.client.rpc('pull_changes', {
          p_hospital_code: clinicACode,
          p_since_seq: cursor,
          p_limit: 4,
        })
        expect(error).toBeNull()
        for (const ch of data.changes as Array<{
          table: string
          seq: number
          row: { id: string }
        }>) {
          const key = `${ch.table}:${ch.row.id}`
          expect(seenRows.has(key)).toBe(false)
          seenRows.set(key, ch.seq)
        }
        cursor = data.next_seq
        if (!data.has_more) {
          await new Promise((res) => setTimeout(res, 25))
        }
      }
    }

    const batchTime = new Date().toISOString()
    const pushPromise = Promise.all([
      ...patientOps.map((op) =>
        cashierA.client.rpc('push_ops', {
          p_hospital_code: clinicACode,
          p_ops: [op],
          p_sent_at: batchTime,
        }),
      ),
      ...serviceOps.map((op) =>
        adminA.client.rpc('push_ops', {
          p_hospital_code: clinicACode,
          p_ops: [op],
          p_sent_at: batchTime,
        }),
      ),
    ])

    const readerPromise = pullLoop()
    const pushResults = await pushPromise
    for (const res of pushResults) {
      expect(res.error).toBeNull()
      expect(res.data[0].status).toBe('ok')
    }
    await new Promise((res) => setTimeout(res, 80))
    pulling = false
    await readerPromise

    while (true) {
      const { data, error } = await cashierA.client.rpc('pull_changes', {
        p_hospital_code: clinicACode,
        p_since_seq: cursor,
        p_limit: 4,
      })
      expect(error).toBeNull()
      for (const ch of data.changes as Array<{
        table: string
        seq: number
        row: { id: string }
      }>) {
        const key = `${ch.table}:${ch.row.id}`
        expect(seenRows.has(key)).toBe(false)
        seenRows.set(key, ch.seq)
      }
      cursor = data.next_seq
      if (!data.has_more) break
    }

    for (const op of patientOps) {
      expect(seenRows.has(`patients:${op.payload.id}`)).toBe(true)
    }
    for (const op of serviceOps) {
      expect(seenRows.has(`services:${op.payload.id}`)).toBe(true)
    }
  })

  it('delivers private hospital broadcasts only to active same-hospital staff, blocks browser sends, and cuts off deactivated staff on reconnect', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const adminB = await signInStaff(adminBCreds.email, adminBCreds.password)

    const a2Pw = 'StaffA2#2026'
    const a2Res = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create',
        full_name: 'Temp Staff A2',
        username: 'tempa2',
        password: a2Pw,
        roles: ['cashier'],
        must_change_password: false,
      }),
    })
    expect(a2Res.status).toBe(201)
    const a2StaffId = ((await a2Res.json()) as { staff: { id: string } }).staff
      .id
    const staffA2 = await signInStaff(
      `tempa2.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      a2Pw,
    )

    const receivedSeqs: number[] = []
    const chCashier = cashierA.client.channel(`clinic:${clinicAId}`, {
      config: { private: true },
    })
    const subscribeCashier = new Promise<string>((resolve) => {
      chCashier
        .on('broadcast', { event: 'clinic_change' }, (msg) => {
          if (typeof msg.payload?.seq === 'number') {
            receivedSeqs.push(msg.payload.seq)
          }
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR')
            resolve(status)
        })
    })
    expect(await subscribeCashier).toBe('SUBSCRIBED')

    await chCashier.send({
      type: 'broadcast',
      event: 'clinic_change',
      payload: { seq: 99999 },
    })
    await new Promise((r) => setTimeout(r, 150))
    expect(receivedSeqs).not.toContain(99999)

    const chB = adminB.client.channel(`clinic:${clinicAId}`, {
      config: { private: true },
    })
    const statusB = await new Promise<string>((resolve) => {
      chB.subscribe((status) => {
        if (
          status === 'SUBSCRIBED' ||
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT'
        ) {
          resolve(status)
        }
      })
    })
    expect(statusB).not.toBe('SUBSCRIBED')
    await adminB.client.removeChannel(chB)

    const { data: pushData } = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            name: 'Broadcast Check',
            category: 'other',
            price: 500,
            active: true,
          },
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    const expectedSeq = Number(pushData[0].seq)

    await expect
      .poll(() => receivedSeqs.includes(expectedSeq), { timeout: 5000 })
      .toBe(true)

    const deactRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'deactivate',
        staff_id: a2StaffId,
      }),
    })
    expect(deactRes.status).toBe(200)

    // Verify staff.set_active logged to ops
    const { data: activeLogs } = await adminA.client
      .from('ops')
      .select('type, content')
      .eq('clinic_id', clinicAId)
      .eq('type', 'staff.set_active')
    expect(
      activeLogs?.some(
        (l) =>
          (l.content as { target_staff_id?: string }).target_staff_id ===
          a2StaffId,
      ),
    ).toBe(true)

    const afterDeactRpc = await staffA2.client.rpc('pull_changes', {
      p_hospital_code: clinicACode,
      p_since_seq: 0,
      p_limit: 10,
    })
    expect(afterDeactRpc.error).not.toBeNull()

    const chA2 = staffA2.client.channel(`clinic:${clinicAId}`, {
      config: { private: true },
    })
    const statusA2 = await new Promise<string>((resolve) => {
      chA2.subscribe((status) => {
        if (
          status === 'SUBSCRIBED' ||
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT'
        ) {
          resolve(status)
        }
      })
    })
    expect(statusA2).not.toBe('SUBSCRIBED')

    await staffA2.client.removeChannel(chA2)
    await cashierA.client.removeChannel(chCashier)
    await adminA.client.removeAllChannels()
    await adminB.client.removeAllChannels()
  })

  it('validates staff-admin roles, reset_password ops logging, cross-hospital protection, and last Admin guard', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )

    const nonAdminRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cashierA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          full_name: 'Bad',
          username: 'badu',
          password: 'longpassword123',
          roles: ['cashier'],
        }),
      },
    )
    expect(nonAdminRes.status).toBe(403)

    const crossHospitalRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicBCode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          full_name: 'Cross',
          username: 'crossu',
          password: 'ValidPassword123',
          roles: ['cashier'],
        }),
      },
    )
    expect(crossHospitalRes.status).toBe(403)

    // Admin A updates Cashier A's roles and resets password -> both recorded in ops without passwords
    const { data: cashierRow } = await adminClient
      .from('staff')
      .select('id')
      .eq('clinic_id', clinicAId)
      .eq('username', 'cashiera')
      .single()

    const setRolesRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'set_roles',
          staff_id: cashierRow!.id,
          roles: ['cashier', 'viewer'],
        }),
      },
    )
    expect(setRolesRes.status).toBe(200)

    const resetPwRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'reset_password',
        staff_id: cashierRow!.id,
        password: 'ResetCashier#2026!',
        must_change_password: false,
      }),
    })
    expect(resetPwRes.status).toBe(200)
    cashierACreds.password = 'ResetCashier#2026!'

    const { data: staffOps } = await adminA.client
      .from('ops')
      .select('type, content')
      .eq('clinic_id', clinicAId)
      .in('type', ['staff.set_roles', 'staff.reset_password'])
    expect(staffOps?.some((o) => o.type === 'staff.set_roles')).toBe(true)
    expect(staffOps?.some((o) => o.type === 'staff.reset_password')).toBe(true)
    expect(JSON.stringify(staffOps)).not.toContain('ResetCashier#2026!')

    // Last active Admin on Clinic B cannot be deactivated or stripped of admin role
    const adminB = await signInStaff(adminBCreds.email, adminBCreds.password)
    const { data: bAdmins } = await adminClient
      .from('staff')
      .select('id')
      .eq(
        'clinic_id',
        (
          await adminClient
            .from('clinics')
            .select('id')
            .eq('code', clinicBCode)
            .single()
        ).data!.id,
      )
      .contains('roles', ['admin'])
      .eq('active', true)
    expect(bAdmins).toHaveLength(1)

    const lastAdminDeact = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminB.token}`,
          'X-Hospital-Code': clinicBCode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'deactivate',
          staff_id: bAdmins![0].id,
        }),
      },
    )
    expect(lastAdminDeact.status).toBe(400)

    const lastAdminRoleDrop = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminB.token}`,
          'X-Hospital-Code': clinicBCode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'set_roles',
          staff_id: bAdmins![0].id,
          roles: ['viewer'],
        }),
      },
    )
    expect(lastAdminRoleDrop.status).toBe(400)
  })

  it('publishes public brand files with exact PNG validation, full app URLs, and cross-hospital protection', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const adminB = await signInStaff(adminBCreds.email, adminBCreds.password)

    const [brandARes, manifestARes, brandBRes] = await Promise.all([
      fetch(
        `${SUPABASE_URL}/storage/v1/object/public/brand/${clinicACode}/brand.json`,
      ),
      fetch(
        `${SUPABASE_URL}/storage/v1/object/public/brand/${clinicACode}/manifest.webmanifest`,
      ),
      fetch(
        `${SUPABASE_URL}/storage/v1/object/public/brand/${clinicBCode}/brand.json`,
      ),
    ])

    expect(brandARes.status).toBe(200)
    expect(manifestARes.status).toBe(200)
    expect(brandBRes.status).toBe(200)

    const brandAJson = (await brandARes.json()) as {
      code: string
      colour: string
      icon192: string
    }
    const manifestAJson = (await manifestARes.json()) as {
      id: string
      start_url: string
      scope: string
    }

    expect(brandAJson.code).toBe(clinicACode)
    expect(manifestAJson.id).toBe(`${APP_URL}/h/${clinicACode}/`)

    const goodForm = new FormData()
    goodForm.append(
      'icon192',
      new Blob([buildTinySolidPng(192, 192)], { type: 'image/png' }),
      '192.png',
    )
    goodForm.append(
      'icon512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      '512.png',
    )
    goodForm.append(
      'iconMaskable512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      'm.png',
    )

    const crossBrandRes = await fetch(
      `${SUPABASE_URL}/functions/v1/brand-files`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminB.token}`,
          'X-Hospital-Code': clinicACode,
        },
        body: goodForm,
      },
    )
    expect(crossBrandRes.status).toBe(403)
  })

  it('seeds full benchmark hospital without timeout, verifies index plans across all 19 pull_changes tables after ANALYZE, and downloads every row once', async () => {
    const benchCode = `srv-full-${runId}`
    createdSampleCodes.push(benchCode)

    const fullOut = execFileSync(
      'node',
      ['scripts/sample-hospital.mjs', '--mode', 'full', '--code', benchCode],
      { encoding: 'utf8' },
    )
    expect(fullOut).toContain(
      `Full benchmark sample hospital created: ${benchCode}`,
    )

    const passMatch = fullOut.match(/one-time password:\s*(.+)/)
    expect(passMatch).not.toBeNull()
    const benchEmail = `admin.${benchCode}@${STAFF_EMAIL_DOMAIN}`
    const benchInitPw = passMatch![1].trim()
    const benchSession = await signInStaff(benchEmail, benchInitPw)
    await unlockOwnPassword(
      benchCode,
      benchSession.token,
      benchInitPw,
      'BenchUnlocked#2026!',
    )

    // Run ANALYZE inside local Postgres so planner statistics reflect all 364k+ rows
    execFileSync(
      'docker',
      [
        'exec',
        'supabase_db_MPG_Carehub',
        'psql',
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-c',
        'ANALYZE;',
      ],
      { encoding: 'utf8' },
    )

    const { data: benchClinic } = await adminClient
      .from('clinics')
      .select('id, last_seq')
      .eq('code', benchCode)
      .single()

    const { data: allPlans, error: planErr } = await adminClient.rpc(
      'mpg_explain_pull_plans',
      {
        p_clinic_id: benchClinic!.id,
        p_since_seq: 0,
      },
    )
    expect(planErr).toBeNull()

    const plans = allPlans as Record<string, string>
    const largeTables = [
      'patients',
      'visits',
      'bill_items',
      'payments',
      'products',
      'product_units',
    ]
    for (const tbl of largeTables) {
      const plan = plans[tbl]
      expect(plan).toBeTruthy()
      expect(plan).toContain('Index Scan')
      expect(plan).not.toContain(`Seq Scan on ${tbl}`)
      expect(plan).toContain('rows=1001')
    }
    console.log(
      '\n--- Full Sample pull_changes Query Plans (after ANALYZE) ---',
    )
    for (const tbl of Object.keys(plans)) {
      console.log(`[${tbl}]\n${plans[tbl]}`)
    }

    // Download the entire full benchmark hospital page by page using pull_changes(limit=1000)
    const t0 = performance.now()
    let cursor = 0
    let pages = 0
    let totalBytes = 0
    const countsByTable: Record<string, number> = {}
    const seenIds = new Set<string>()

    while (true) {
      const { data, error } = await benchSession.client.rpc('pull_changes', {
        p_hospital_code: benchCode,
        p_since_seq: cursor,
        p_limit: 1000,
      })
      expect(error).toBeNull()
      pages++
      totalBytes += Buffer.byteLength(JSON.stringify(data), 'utf8')

      for (const ch of data.changes as Array<{
        table: string
        seq: number
        row: { id: string }
      }>) {
        const key = `${ch.table}:${ch.row.id}`
        expect(seenIds.has(key)).toBe(false)
        seenIds.add(key)
        countsByTable[ch.table] = (countsByTable[ch.table] ?? 0) + 1
      }

      cursor = data.next_seq
      if (!data.has_more) break
    }

    const elapsedMs = performance.now() - t0
    console.log(
      `\n[Full Download] pages=${pages} rows=${seenIds.size} elapsed=${elapsedMs.toFixed(0)}ms size=${(totalBytes / (1024 * 1024)).toFixed(2)}MB`,
    )
    expect(countsByTable.patients).toBe(20000)
    expect(countsByTable.visits).toBe(60000)
    expect(countsByTable.bill_items).toBe(200000)
    expect(countsByTable.payments).toBe(80000)
    expect(countsByTable.products).toBe(2000)
    expect(countsByTable.product_units).toBe(2000)
  }, 180000)

  it('protects real hospitals from sample-hospital delete, cleans up failed create-hospital attempts, enforces 30-char short names, and refuses remote URLs', async () => {
    // 1. Real hospital (no --sample) cannot be removed by sample-hospital --mode remove
    const realCode = `srv-real-${runId}`
    const createRealOut = execFileSync(
      'node',
      [
        'scripts/create-hospital.mjs',
        '--code',
        realCode,
        '--name',
        'Real Clinic Protected',
      ],
      { encoding: 'utf8' },
    )
    expect(createRealOut).toContain('Hospital created successfully.')

    const removeReal = spawnSync(
      'node',
      ['scripts/sample-hospital.mjs', '--mode', 'remove', '--code', realCode],
      { encoding: 'utf8' },
    )
    expect(removeReal.status).not.toBe(0)
    expect(removeReal.stderr).toContain('Refusing to delete real')

    // Clean up real test clinic manually using admin API
    const { data: realRow } = await adminClient
      .from('clinics')
      .select('id, staff(user_id)')
      .eq('code', realCode)
      .single()
    if (realRow) {
      await adminClient.rpc('mpg_cleanup_failed_hospital_setup', {
        p_clinic_id: realRow.id,
      })
      for (const s of (realRow.staff as Array<{ user_id: string }>) ?? []) {
        await adminClient.auth.admin.deleteUser(s.user_id)
      }
      const { data: files } = await adminClient.storage
        .from('brand')
        .list(realCode)
      if (files?.length) {
        await adminClient.storage
          .from('brand')
          .remove(files.map((f) => `${realCode}/${f.name}`))
      }
    }

    // 2. Halfway failure in create-hospital leaves zero orphan clinic/staff/auth rows
    const failCode = `srv-fail-${runId}`
    const halfFail = spawnSync(
      'node',
      [
        'scripts/create-hospital.mjs',
        '--sample',
        '--code',
        failCode,
        '--name',
        'Half Fail Hospital',
        '--simulate-failure',
      ],
      { encoding: 'utf8' },
    )
    expect(halfFail.status).not.toBe(0)
    const { data: orphanClinic } = await adminClient
      .from('clinics')
      .select('id')
      .eq('code', failCode)
      .maybeSingle()
    expect(orphanClinic).toBeNull()

    // 3. Hospital name > 30 chars without --short-name refuses cleanly
    const longNameRes = spawnSync(
      'node',
      [
        'scripts/create-hospital.mjs',
        '--code',
        `srv-long-${runId}`,
        '--name',
        'Hopital General Regional Tres Long Sans Nom Court',
      ],
      { encoding: 'utf8' },
    )
    expect(longNameRes.status).not.toBe(0)
    expect(longNameRes.stderr).toContain('30 characters')

    // 4. Remote target refusal
    const refused = spawnSync('node', ['scripts/mark-restored.mjs', '--all'], {
      env: {
        ...process.env,
        SUPABASE_URL: 'https://not-local.supabase.co',
        SUPABASE_SECRET_KEY: 'dummy',
        ALLOW_REMOTE_SUPABASE: 'false',
      },
      encoding: 'utf8',
    })
    expect(refused.status).not.toBe(0)
    expect(refused.stderr).toContain('Refusing non-local Supabase target')
  })

  it('supports op.set_aside for Admins, rejects setting aside already-saved ops, ignores refused ops arriving later, and bounds patient/device counters', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )

    const { data: cashierStaff } = await adminA.client
      .from('staff')
      .select('id')
      .eq('clinic_id', clinicAId)
      .eq('username', 'cashiera')
      .single()

    // 1. Saved patient op -> setting it aside must be refused with 'op_already_saved'
    const savedOpId = randomUUID()
    const savedPatientId = randomUUID()
    const { data: savedPush } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: savedOpId,
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: savedPatientId,
            patient_number: 'P-8001',
            full_name: 'Saved Patient',
            sex: 'female',
          },
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(savedPush[0].status).toBe('ok')

    const { data: alreadySavedRes } = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'op.set_aside',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            refused_op_id: savedOpId,
            reason: 'Entered twice by mistake',
            op_type: 'patient.create',
            op_content: { id: savedPatientId },
            maker_staff_id: cashierStaff!.id,
            op_device_time: new Date().toISOString(),
          },
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(alreadySavedRes[0].status).toBe('rejected')
    expect(alreadySavedRes[0].reason).toBe('op_already_saved')

    // 2. Unapplied op set aside by Admin -> stored in ops, and if that op arrives later it is NOT applied
    const setAsideTargetOpId = randomUUID()
    const blockedPatientId = randomUUID()
    const setAsidePayload = {
      refused_op_id: setAsideTargetOpId,
      reason: 'Wrong clinic role, entered on another desk',
      op_type: 'patient.create',
      op_content: {
        id: blockedPatientId,
        patient_number: 'P-8002',
        full_name: 'Should Not Apply',
        sex: 'male',
      },
      maker_staff_id: cashierStaff!.id,
      op_device_time: '2026-12-24T09:30:00.000Z',
    }

    // Cashier is refused op.set_aside
    const { data: cashierSetAside } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'op.set_aside',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: setAsidePayload,
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(cashierSetAside[0].status).toBe('rejected')
    expect(cashierSetAside[0].reason).toBe('forbidden_role')

    // Admin succeeds
    const adminSetAsideOpId = randomUUID()
    const { data: adminSetAside } = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: adminSetAsideOpId,
          type: 'op.set_aside',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: setAsidePayload,
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(adminSetAside[0].status).toBe('ok')

    const { data: loggedSetAside } = await adminA.client
      .from('ops')
      .select('type, content, status')
      .eq('id', adminSetAsideOpId)
      .single()
    expect(loggedSetAside?.type).toBe('op.set_aside')
    expect(loggedSetAside?.status).toBe('ok')
    expect(loggedSetAside?.content).toEqual(setAsidePayload)

    // Refused op arrives later: must NOT be applied
    const { data: lateArrival } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: setAsideTargetOpId,
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: '2026-12-24T09:30:00.000Z',
          payload: setAsidePayload.op_content,
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(lateArrival[0].status).toBe('rejected')
    const { data: blockedPatient } = await cashierA.client
      .from('patients')
      .select('id')
      .eq('id', blockedPatientId)
      .maybeSingle()
    expect(blockedPatient).toBeNull()

    // 3. Patient number counter bounds: only P-<digits> within 100,000 above counter moves it
    const { data: clinicBefore } = await adminA.client
      .from('clinics')
      .select('next_patient_seq, next_device_number')
      .eq('id', clinicAId)
      .single()
    const startPatientSeq = Number(clinicBefore!.next_patient_seq)

    const { data: edgePush } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            patient_number: 'EXT-999999',
            full_name: 'External Format Patient',
            sex: 'female',
          },
        },
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            patient_number: `P-${startPatientSeq + 100001}`,
            full_name: 'Too Far Ahead Patient',
            sex: 'male',
          },
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(edgePush[0].status).toBe('ok')
    expect(edgePush[1].status).toBe('ok')

    const { data: clinicAfterFar } = await adminA.client
      .from('clinics')
      .select('next_patient_seq, next_device_number')
      .eq('id', clinicAId)
      .single()
    expect(Number(clinicAfterFar!.next_patient_seq)).toBe(startPatientSeq)

    const allowedNum = startPatientSeq + 50
    const { data: withinPush } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            patient_number: `P-${allowedNum}`,
            full_name: 'Normal Gap Patient',
            sex: 'female',
          },
        },
      ],
      p_sent_at: new Date().toISOString(),
    })
    expect(withinPush[0].status).toBe('ok')

    const { data: clinicAfterWithin } = await adminA.client
      .from('clinics')
      .select('next_patient_seq, next_device_number')
      .eq('id', clinicAId)
      .single()
    expect(Number(clinicAfterWithin!.next_patient_seq)).toBe(allowedNum + 1)

    // 4. register_device refuses restored number > 1,000 above counter
    const nextDev = Number(clinicAfterWithin!.next_device_number)
    const { error: tooHighDevErr } = await adminA.client.rpc(
      'register_device',
      {
        p_hospital_code: clinicACode,
        p_label: 'Restored Too High',
        p_department: 'cashier',
        p_device_id: randomUUID(),
        p_device_number: nextDev + 1001,
      },
    )
    expect(tooHighDevErr).not.toBeNull()

    const { data: okDevData, error: okDevErr } = await adminA.client.rpc(
      'register_device',
      {
        p_hospital_code: clinicACode,
        p_label: 'Restored Max Allowed',
        p_department: 'cashier',
        p_device_id: randomUUID(),
        p_device_number: nextDev + 1000,
      },
    )
    expect(okDevErr).toBeNull()
    expect(okDevData.device_number).toBe(nextDev + 1000)
  })

  it('supports Stage 3 Step 2 additions: nullable service price, staff activate & set_name, update_device & pull last_seen', async () => {
    const adminClient = makeAdminClient()
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )

    // 1. Nullable service price
    const nullPriceSvcId = randomUUID()
    const { data: nullSvcPush, error: nullSvcErr } = await adminA.client.rpc(
      'push_ops',
      {
        p_hospital_code: clinicACode,
        p_ops: [
          {
            op_id: randomUUID(),
            type: 'service.save',
            device_id: clinicADeviceId,
            created_at: new Date().toISOString(),
            payload: {
              id: nullPriceSvcId,
              name: 'Unpriced Consultation',
              category: 'consultation',
              price: null,
              active: true,
            },
          },
        ],
        p_sent_at: new Date().toISOString(),
      },
    )
    expect(nullSvcErr).toBeNull()
    expect(nullSvcPush[0].status).toBe('ok')
    const { data: svcRow } = await adminA.client
      .from('services')
      .select('price')
      .eq('id', nullPriceSvcId)
      .single()
    expect(svcRow?.price).toBeNull()

    // 2. staff-admin: set_name, set_active rejects active: true, activate sets OTP + must_change_password + logs + ends old sessions
    const { data: cRow } = await adminClient
      .from('staff')
      .select('id, user_id')
      .eq('clinic_id', clinicAId)
      .eq('username', 'cashiera')
      .single()

    const setNameRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'set_name',
        staff_id: cRow!.id,
        full_name: 'Cashier Updated Name',
      }),
    })
    expect(setNameRes.status).toBe(200)
    const setNameBody = (await setNameRes.json()) as {
      staff: { full_name: string }
    }
    expect(setNameBody.staff.full_name).toBe('Cashier Updated Name')

    const oldPasswordBeforeDeactivate = cashierACreds.password
    const deactivateRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'deactivate',
          staff_id: cRow!.id,
        }),
      },
    )
    expect(deactivateRes.status).toBe(200)

    // set_active no longer accepts active: true
    const setActiveTrueRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'set_active',
          staff_id: cRow!.id,
          active: true,
        }),
      },
    )
    expect(setActiveTrueRes.status).toBe(400)

    // Failed activate (weak password) leaves staff deactivated
    const badActivateRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'activate',
          staff_id: cRow!.id,
          password: 'short',
        }),
      },
    )
    expect(badActivateRes.status).toBe(400)
    const { data: stillInactive } = await adminClient
      .from('staff')
      .select('active')
      .eq('id', cRow!.id)
      .single()
    expect(stillInactive?.active).toBe(false)

    // Valid activate: sets new OTP, active=true, must_change_password=true, invalidates old password & old login
    const reactivateOtp = 'Reactivate#2026!'
    const activateRes = await fetch(
      `${SUPABASE_URL}/functions/v1/staff-admin`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'activate',
          staff_id: cRow!.id,
          password: reactivateOtp,
        }),
      },
    )
    expect(activateRes.status).toBe(200)
    const actBody = (await activateRes.json()) as {
      staff: { active: boolean; must_change_password: boolean }
    }
    expect(actBody.staff.active).toBe(true)
    expect(actBody.staff.must_change_password).toBe(true)

    // Old login on another computer is refused
    const oldSessionPull = await cashierA.client.rpc('pull_changes', {
      p_hospital_code: clinicACode,
      p_since_seq: 0,
      p_limit: 10,
    })
    expect(oldSessionPull.error).not.toBeNull()

    // Old password cannot sign in
    const oldAnon = makeAnonClient()
    const { error: oldPwErr } = await oldAnon.auth.signInWithPassword({
      email: cashierACreds.email,
      password: oldPasswordBeforeDeactivate,
    })
    expect(oldPwErr).not.toBeNull()

    // Activity log records both staff.set_name and staff.activate without passwords
    const { data: step2StaffOps } = await adminA.client
      .from('ops')
      .select('type, content')
      .eq('clinic_id', clinicAId)
      .in('type', ['staff.set_name', 'staff.activate'])
    expect(step2StaffOps?.some((o) => o.type === 'staff.set_name')).toBe(true)
    expect(step2StaffOps?.some((o) => o.type === 'staff.activate')).toBe(true)
    expect(JSON.stringify(step2StaffOps)).not.toContain(reactivateOtp)

    // Finish reactivating Cashier A password so other checks keep valid creds
    const reactivatedSession = await signInStaff(
      cashierACreds.email,
      reactivateOtp,
    )
    const finalCashierPw = 'CashierAfterReactivate#1'
    await unlockOwnPassword(
      clinicACode,
      reactivatedSession.token,
      reactivateOtp,
      finalCashierPw,
    )
    cashierACreds.password = finalCashierPw

    // 3. update_device: Admin only, unique case-insensitive name, preserves last_seen
    const cashierB = await signInStaff(cashierACreds.email, finalCashierPw)
    const { error: nonAdminDevErr } = await cashierB.client.rpc(
      'update_device',
      {
        p_hospital_code: clinicACode,
        p_device_id: clinicADeviceId,
        p_label: 'Unauthorized Rename',
        p_department: 'office',
      },
    )
    expect(nonAdminDevErr).not.toBeNull()

    const oldSeen = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    await adminClient
      .from('devices')
      .update({ last_seen: oldSeen })
      .eq('id', clinicADeviceId)

    const { data: updatedDev, error: updateDevErr } = await adminA.client.rpc(
      'update_device',
      {
        p_hospital_code: clinicACode,
        p_device_id: clinicADeviceId,
        p_label: 'Reception Main',
        p_department: 'office',
      },
    )
    expect(updateDevErr).toBeNull()
    expect(updatedDev.label).toBe('Reception Main')
    expect(updatedDev.department).toBe('office')
    expect(new Date(updatedDev.last_seen).getTime()).toBe(
      new Date(oldSeen).getTime(),
    )

    // Duplicate device label ignoring case is refused
    const { error: dupDevErr } = await adminA.client.rpc('update_device', {
      p_hospital_code: clinicACode,
      p_device_id: clinicADeviceId,
      p_label: 'restored max allowed',
      p_department: 'cashier',
    })
    expect(dupDevErr).not.toBeNull()

    // 4. pull_changes optional p_device_id updates last_seen only if > 5 min old and bumps no seq
    const { data: clinicSeqBefore } = await adminA.client
      .from('clinics')
      .select('last_seq')
      .eq('id', clinicAId)
      .single()
    const { data: pullWithDev, error: pullDevErr } = await adminA.client.rpc(
      'pull_changes',
      {
        p_hospital_code: clinicACode,
        p_since_seq: Number(clinicSeqBefore!.last_seq),
        p_limit: 100,
        p_device_id: clinicADeviceId,
      },
    )
    expect(pullDevErr).toBeNull()
    expect(Number(pullWithDev.last_seq)).toBe(Number(clinicSeqBefore!.last_seq))

    const { data: devAfterPull } = await adminA.client
      .from('devices')
      .select('last_seen')
      .eq('id', clinicADeviceId)
      .single()
    expect(new Date(devAfterPull!.last_seen).getTime()).toBeGreaterThan(
      new Date(oldSeen).getTime(),
    )
  })

  it('preserves offline batch patient order and rejects barcode already used by another active product with owner detail', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierA = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const nowMs = Date.now()
    const baseIso = new Date(nowMs - 500).toISOString()
    const midIso = new Date(nowMs - 400).toISOString()
    const topIso = new Date(nowMs - 300).toISOString()

    const { data: reserved } = await cashierA.client.rpc('reserve_numbers', {
      p_hospital_code: clinicACode,
      p_kind: 'patient',
      p_count: 5,
    })
    const startNum = Number(reserved.start)

    const pUnId = randomUUID()
    const pDeuxId = randomUUID()
    const pTroisId = randomUUID()
    const { data: batchAnswers, error: batchErr } = await cashierA.client.rpc(
      'push_ops',
      {
        p_hospital_code: clinicACode,
        p_sent_at: new Date().toISOString(),
        p_ops: [
          {
            op_id: randomUUID(),
            type: 'patient.create',
            device_id: clinicADeviceId,
            created_at: baseIso,
            payload: {
              id: pUnId,
              patient_number: `P-${String(startNum).padStart(4, '0')}`,
              full_name: 'Order Check Un',
              sex: 'female',
              birth_date: '1990-01-01',
            },
          },
          {
            op_id: randomUUID(),
            type: 'patient.create',
            device_id: clinicADeviceId,
            created_at: midIso,
            payload: {
              id: pDeuxId,
              patient_number: `P-${String(startNum + 1).padStart(4, '0')}`,
              full_name: 'Order Check Deux',
              sex: 'male',
              birth_date: '1990-01-01',
            },
          },
          {
            op_id: randomUUID(),
            type: 'patient.create',
            device_id: clinicADeviceId,
            created_at: topIso,
            payload: {
              id: pTroisId,
              patient_number: `P-${String(startNum + 2).padStart(4, '0')}`,
              full_name: 'Order Check Trois',
              sex: 'female',
              birth_date: '1990-01-01',
            },
          },
        ],
      },
    )
    expect(batchErr).toBeNull()
    expect(batchAnswers).toEqual([
      expect.objectContaining({ status: 'ok' }),
      expect.objectContaining({ status: 'ok' }),
      expect.objectContaining({ status: 'ok' }),
    ])

    const { data: savedOrderRows } = await adminA.client
      .from('patients')
      .select('id, created_at, seq')
      .in('id', [pUnId, pDeuxId, pTroisId])
    const orderMap = new Map(
      (savedOrderRows ?? []).map((r) => [r.id as string, r]),
    )
    expect(new Date(orderMap.get(pUnId)!.created_at).getTime()).toBe(
      new Date(baseIso).getTime(),
    )
    expect(new Date(orderMap.get(pDeuxId)!.created_at).getTime()).toBe(
      new Date(midIso).getTime(),
    )
    expect(new Date(orderMap.get(pTroisId)!.created_at).getTime()).toBe(
      new Date(topIso).getTime(),
    )

    // With wrong clock (>5 min off), server assigns ascending timestamps inside the batch
    const cwFirstId = randomUUID()
    const cwSecondId = randomUUID()
    const badSentAt = new Date(nowMs - 20 * 60_000).toISOString()
    const { data: cwAnswers } = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: badSentAt,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: badSentAt,
          payload: {
            id: cwFirstId,
            patient_number: `P-${String(startNum + 3).padStart(4, '0')}`,
            full_name: 'Clock Wrong First',
            sex: 'female',
            birth_date: '1991-01-01',
          },
        },
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date(nowMs - 30 * 60_000).toISOString(),
          payload: {
            id: cwSecondId,
            patient_number: `P-${String(startNum + 4).padStart(4, '0')}`,
            full_name: 'Clock Wrong Second',
            sex: 'male',
            birth_date: '1991-01-01',
          },
        },
      ],
    })
    expect(cwAnswers.map((a: { status: string }) => a.status)).toEqual([
      'ok',
      'ok',
    ])
    const { data: cwRows } = await adminA.client
      .from('patients')
      .select('id, created_at')
      .in('id', [cwFirstId, cwSecondId])
    const cwMap = new Map((cwRows ?? []).map((r) => [r.id as string, r]))
    expect(
      new Date(cwMap.get(cwSecondId)!.created_at).getTime(),
    ).toBeGreaterThan(new Date(cwMap.get(cwFirstId)!.created_at).getTime())

    // Active product barcode conflict must reject instead of stealing
    const prodAId = randomUUID()
    const unitAId = randomUUID()
    const prodBId = randomUUID()
    const unitBId = randomUUID()
    const sharedCode = '6150009998882'

    await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: prodAId,
            name: 'Amoxicillin Owns It',
            strength: '500 mg',
            form: 'tablet',
            category: 'antibiotics',
            smallest_unit_name: 'tablet',
            low_stock_level: 0,
            active: true,
            units: [
              {
                id: unitAId,
                name: 'tablet',
                size: 1,
                selling_price: 200,
                active: true,
              },
            ],
          },
        },
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: prodBId,
            name: 'Ciprofloxacin Steal Attempt',
            strength: '500 mg',
            form: 'tablet',
            category: 'antibiotics',
            smallest_unit_name: 'tablet',
            low_stock_level: 0,
            active: true,
            units: [
              {
                id: unitBId,
                name: 'tablet',
                size: 1,
                selling_price: 300,
                active: true,
              },
            ],
          },
        },
        {
          op_id: randomUUID(),
          type: 'barcode.link',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            product_id: prodAId,
            unit_id: unitAId,
            code: sharedCode,
            active: true,
          },
        },
      ],
    })

    const { data: stealAnswers, error: stealErr } = await adminA.client.rpc(
      'push_ops',
      {
        p_hospital_code: clinicACode,
        p_sent_at: new Date().toISOString(),
        p_ops: [
          {
            op_id: randomUUID(),
            type: 'barcode.link',
            device_id: clinicADeviceId,
            created_at: new Date().toISOString(),
            payload: {
              id: randomUUID(),
              product_id: prodBId,
              unit_id: unitBId,
              code: sharedCode,
              active: true,
            },
          },
        ],
      },
    )
    expect(stealErr).toBeNull()
    expect(stealAnswers[0].status).toBe('rejected')
    expect(stealAnswers[0].reason).toBe('barcode_in_use')
    expect(stealAnswers[0].detail).toContain('Amoxicillin Owns It')
  })

  it('Stage 4 cashier RPCs enforce billing, refund/correction, overpaid, later, and closing rules end-to-end', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierAInit = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const { data: cashierRow } = await adminClient
      .from('staff')
      .select('must_change_password')
      .eq('user_id', cashierAInit.userId)
      .single()
    let cashierA = cashierAInit
    if (cashierRow?.must_change_password) {
      const nextPwd = `CashierTest-${runId}!`
      await unlockOwnPassword(
        clinicACode,
        cashierAInit.token,
        cashierACreds.password,
        nextPwd,
      )
      cashierACreds.password = nextPwd
      cashierA = await signInStaff(cashierACreds.email, cashierACreds.password)
    }
    const adminB = await signInStaff(adminBCreds.email, adminBCreds.password)
    const { data: devB, error: devBErr } = await adminB.client.rpc(
      'register_device',
      {
        p_hospital_code: clinicBCode,
        p_label: 'Admin B Desk',
        p_department: 'office',
      },
    )
    expect(devBErr).toBeNull()
    const clinicBDeviceId = (devB as { id: string }).id

    const svcId = randomUUID()
    const unpricedSvcId = randomUUID()
    const prodId = randomUUID()
    const unitId = randomUUID()
    const ptId = randomUUID()
    const visitId = randomUUID()
    const itemSvcId = randomUUID()
    const itemUnpricedId = randomUUID()
    const pay1Id = randomUUID()
    const refund1Id = randomUUID()
    const corrPayId = randomUUID()
    const newPayId = randomUUID()
    const closingId = randomUUID()

    // Seed service, unpriced service, product+unit, and patient as Admin + Cashier A
    const seedAdminOps = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: svcId,
            name: 'Doctor Consult',
            category: 'consultation',
            price: 3000,
            active: true,
          },
        },
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: unpricedSvcId,
            name: 'Emergency Sutures',
            category: 'procedure',
            price: null,
            active: true,
          },
        },
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: prodId,
            name: 'Ibuprofen 400',
            strength: '400 mg',
            form: 'tablet',
            category: 'analgesics',
            smallest_unit_name: 'tablet',
            low_stock_level: 10,
            active: true,
            units: [
              {
                id: unitId,
                name: 'tablet',
                size: 1,
                selling_price: 200,
                active: true,
              },
            ],
          },
        },
      ],
    })
    expect(seedAdminOps.error).toBeNull()
    expect(
      seedAdminOps.data.every((r: { status: string }) => r.status === 'ok'),
    ).toBe(true)

    const createPt = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: ptId,
            patient_number: 'P-8801',
            full_name: 'Stage4 Server Patient',
            phone: null,
            sex: 'female',
            birth_date: null,
            birth_date_is_estimated: false,
            is_unknown_patient: false,
            address: null,
            next_of_kin: null,
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: visitId,
            patient_id: ptId,
            visit_number: 'V-08801',
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: true,
            items: [
              {
                id: itemSvcId,
                kind: 'service',
                service_id: svcId,
                product_id: null,
                name: 'Doctor Consult',
                unit_name: 'service',
                unit_size: 1,
                quantity: 1,
                unit_price: 3000,
                amount: 3000,
                given_at: null,
              },
              {
                id: itemUnpricedId,
                kind: 'service',
                service_id: unpricedSvcId,
                product_id: null,
                name: 'Emergency Sutures',
                unit_name: 'service',
                unit_size: 1,
                quantity: 2,
                unit_price: null,
                amount: null,
                given_at: null,
              },
            ],
          },
        },
      ],
    })
    expect(createPt.error).toBeNull()
    expect(
      createPt.data.every((r: { status: string }) => r.status === 'ok'),
    ).toBe(true)

    // Admin sets price for unpriced item; Cashier attempts payment.record > total (overpaid)
    const setPrice = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'bill.set_price',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            bill_item_id: itemUnpricedId,
            unit_price: 1500,
          },
        },
      ],
    })
    expect(setPrice.error).toBeNull()
    expect(setPrice.data[0].status).toBe('ok')

    const originalTakenAt = '2026-12-25T09:00:00.000Z'
    const payRes = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: pay1Id,
            visit_id: visitId,
            receipt_number: 'C1-88001',
            kind: 'payment',
            method: 'cash',
            amount: 8000,
            reference: null,
            taken_at: originalTakenAt,
          },
        },
      ],
    })
    expect(payRes.error).toBeNull()
    expect(payRes.data[0].status).toBe('ok')

    // Verify overpaid issue created (total 6000 vs paid 8000 => -2000)
    const { data: overpaidIssues } = await adminClient
      .from('issues')
      .select('kind, details')
      .eq('clinic_id', clinicAId)
      .eq('kind', 'overpaid')
      .eq('record_id', pay1Id)
    expect(overpaidIssues).toHaveLength(1)

    // Refund 2000, then concurrent offline correct -> saves both + flags payment_changed_twice
    const refRes = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: refund1Id,
            visit_id: visitId,
            corrects_payment_id: pay1Id,
            receipt_number: 'C1-88002',
            amount: 2000,
            reason: 'Give back overpayment',
            taken_at: new Date().toISOString(),
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitId,
            corrects_payment_id: pay1Id,
            correction_payment_id: corrPayId,
            correction_receipt_number: 'C1-88003',
            new_payment_id: newPayId,
            new_receipt_number: 'C1-88004',
            new_method: 'mtn_momo',
            new_amount: 6000,
            new_reference: 'MOMO-88',
            reason: 'Concurrent offline fix',
          },
        },
      ],
    })
    expect(refRes.error).toBeNull()
    expect(refRes.data[0].status).toBe('ok')
    expect(refRes.data[1].status).toBe('ok')

    const { data: twiceIssues } = await adminClient
      .from('issues')
      .select('kind')
      .eq('clinic_id', clinicAId)
      .eq('kind', 'payment_changed_twice')
      .eq('record_id', pay1Id)
    expect(twiceIssues).toHaveLength(1)

    // Verify new replacement payment inherited original taken_at
    const { data: replRow } = await adminClient
      .from('payments')
      .select('taken_at, method, amount')
      .eq('id', newPayId)
      .single()
    expect(new Date(replRow!.taken_at).toISOString()).toBe(originalTakenAt)
    expect(replRow!.method).toBe('mtn_momo')
    expect(replRow!.amount).toBe(6000)

    // Close open payments for Cashier A on device A (closing only those from our test visit)
    const closeRes = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'cash.close',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: closingId,
            closed_at: new Date().toISOString(),
            counted_cash: 1000,
            note: 'End of test shift',
            payment_ids: [pay1Id, refund1Id, corrPayId, newPayId],
          },
        },
      ],
    })
    expect(closeRes.error).toBeNull()
    expect(closeRes.data[0].status).toBe('ok')

    const { data: ccRow } = await adminClient
      .from('cash_closings')
      .select(
        'expected_by_method, corrections_by_method, difference, counted_cash',
      )
      .eq('id', closingId)
      .single()
    // cash: +8000 -2000 -8000 = -2000; mtn_momo: +6000; difference = 1000 - (-2000) = 3000
    expect(ccRow!.expected_by_method).toEqual({ cash: -2000, mtn_momo: 6000 })
    expect(ccRow!.corrections_by_method).toEqual({})
    expect(ccRow!.difference).toBe(3000)

    // Clinic B isolation: Hospital B admin cannot set price on Hospital A bill item
    const crossClinicRes = await adminB.client.rpc('push_ops', {
      p_hospital_code: clinicBCode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'bill.set_price',
          device_id: clinicBDeviceId,
          created_at: new Date().toISOString(),
          payload: {
            bill_item_id: itemUnpricedId,
            unit_price: 500,
          },
        },
      ],
    })
    expect(crossClinicRes.error).toBeNull()
    expect(crossClinicRes.data[0].status).toBe('rejected')
    expect(crossClinicRes.data[0].reason).toBe('clinic_conflict')
  })

  it('Stage 4 money, concurrency, corrections (open & closed), and role/hospital permission matrix', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierAInit = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const { data: cRow } = await adminClient
      .from('staff')
      .select('must_change_password, id')
      .eq('user_id', cashierAInit.userId)
      .single()
    let cashierA = cashierAInit
    if (cRow?.must_change_password) {
      const nextPwd = `CashierMat-${runId}!`
      await unlockOwnPassword(
        clinicACode,
        cashierAInit.token,
        cashierACreds.password,
        nextPwd,
      )
      cashierACreds.password = nextPwd
      cashierA = await signInStaff(cashierACreds.email, cashierACreds.password)
    }

    // Create dedicated Cashier 2, Pharmacist, Storekeeper, Viewer on Hospital A
    const createRoleStaff = async (username: string, roles: string[]) => {
      const pwd = `Pass-${runId}-${username}!`
      const res = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminA.token}`,
          'X-Hospital-Code': clinicACode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          username,
          full_name: `Test ${username}`,
          roles,
          password: pwd,
        }),
      })
      const body = (await res.json()) as { staff?: { id: string } }
      expect(res.ok).toBe(true)
      const email = `${username}.${clinicACode}@${STAFF_EMAIL_DOMAIN}`
      const s1 = await signInStaff(email, pwd)
      const realPwd = `Real-${runId}-${username}!`
      await unlockOwnPassword(clinicACode, s1.token, pwd, realPwd)
      const s2 = await signInStaff(email, realPwd)
      return { ...s2, staffId: body.staff!.id }
    }

    const cashier2 = await createRoleStaff('c2mat', ['cashier'])
    const pharm = await createRoleStaff('phmat', ['pharmacist'])
    const store = await createRoleStaff('stmat', ['storekeeper'])
    const viewer = await createRoleStaff('vwmat', ['viewer'])

    const { data: dev2Data } = await cashier2.client.rpc('register_device', {
      p_hospital_code: clinicACode,
      p_label: `Cashier2 ${runId}`,
      p_department: 'cashier',
    })
    const dev2Id = (dev2Data as { id: string }).id

    const svcId = randomUUID()
    const ptId = randomUUID()
    const visitOverpaidId = randomUUID()
    const visitCorrId = randomUUID()
    const visitNextCloseId = randomUUID()

    await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: svcId,
            name: 'Matrix Consult',
            category: 'consultation',
            price: 5000,
            active: true,
          },
        },
      ],
    })

    // Open visits and verify wrong qty*price rejected
    const badQtyPrice = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: ptId,
            patient_number: `P-M${runId.slice(0, 4)}`,
            full_name: 'Matrix Patient',
            phone: null,
            sex: 'male',
            birth_date: null,
            birth_date_is_estimated: false,
            is_unknown_patient: false,
            address: null,
            next_of_kin: null,
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            patient_id: ptId,
            visit_number: `V-BAD-${runId.slice(0, 4)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            items: [
              {
                id: randomUUID(),
                kind: 'service',
                service_id: svcId,
                product_id: null,
                name: 'Matrix Consult',
                unit_name: 'service',
                unit_size: 1,
                quantity: 2,
                unit_price: 5000,
                amount: 9999,
                given_at: null,
              },
            ],
          },
        },
      ],
    })
    expect(badQtyPrice.data[0].status).toBe('ok')
    expect(badQtyPrice.data[1].status).toBe('rejected')
    expect(badQtyPrice.data[1].reason).toBe('invalid_content')

    // 1. Two offline computers pay full 5,000 balance of same bill -> both saved, 1 overpaid issue
    const openOverpaid = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: visitOverpaidId,
            patient_id: ptId,
            visit_number: `V-OV-${runId.slice(0, 4)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            items: [
              {
                id: randomUUID(),
                kind: 'service',
                service_id: svcId,
                product_id: null,
                name: 'Matrix Consult',
                unit_name: 'service',
                unit_size: 1,
                quantity: 1,
                unit_price: 5000,
                amount: 5000,
                given_at: null,
              },
            ],
          },
        },
      ],
    })
    expect(openOverpaid.data[0].status).toBe('ok')

    const payDev1Id = randomUUID()
    const payDev2Id = randomUUID()
    await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: payDev1Id,
            visit_id: visitOverpaidId,
            receipt_number: `CM1-${runId.slice(0, 4)}1`,
            kind: 'payment',
            method: 'cash',
            amount: 5000,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: payDev2Id,
            visit_id: visitOverpaidId,
            receipt_number: `CM2-${runId.slice(0, 4)}1`,
            kind: 'payment',
            method: 'cash',
            amount: 5000,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    const { data: ovIssues } = await adminClient
      .from('issues')
      .select('id, record_id')
      .eq('clinic_id', clinicAId)
      .eq('kind', 'overpaid')
      .in('record_id', [payDev1Id, payDev2Id])
    expect(ovIssues).toHaveLength(1)
    expect(ovIssues![0].record_id).toBe(payDev2Id)

    // 2. Direct server checks: invalid method, refund > payment, overlapping refunds -> 1 payment_changed_twice
    const badMethod = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitOverpaidId,
            receipt_number: `CM2-BAD-${runId.slice(0, 3)}`,
            kind: 'payment',
            method: 'crypto',
            amount: 1000,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(badMethod.data[0].reason).toBe('invalid_payment_method')

    const refTooHigh = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitOverpaidId,
            corrects_payment_id: payDev2Id,
            receipt_number: `CM2-R0-${runId.slice(0, 3)}`,
            amount: 6000,
            reason: 'Exceeds payment',
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(refTooHigh.data[0].reason).toBe('refund_exceeds_payment')

    const refAId = randomUUID()
    const refBId = randomUUID()
    const overlapRef = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: refAId,
            visit_id: visitOverpaidId,
            corrects_payment_id: payDev2Id,
            receipt_number: `CM2-RA-${runId.slice(0, 3)}`,
            amount: 3000,
            reason: 'Overlap A',
            taken_at: new Date().toISOString(),
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: refBId,
            visit_id: visitOverpaidId,
            corrects_payment_id: payDev2Id,
            receipt_number: `CM2-RB-${runId.slice(0, 3)}`,
            amount: 3000,
            reason: 'Overlap B',
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(overlapRef.data.map((r: { status: string }) => r.status)).toEqual([
      'ok',
      'ok',
    ])
    const { data: twiceRows } = await adminClient
      .from('issues')
      .select('id')
      .eq('clinic_id', clinicAId)
      .eq('kind', 'payment_changed_twice')
      .eq('record_id', payDev2Id)
    expect(twiceRows).toHaveLength(1)

    // 3. Corrections: 5,000 -> 500, 5,000 -> 0, Cash -> MTN MoMo (OPEN & CLOSED) + payment after closing in next close
    const openCorrVisit = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: visitCorrId,
            patient_id: ptId,
            visit_number: `V-CR-${runId.slice(0, 4)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            items: [],
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: visitNextCloseId,
            patient_id: ptId,
            visit_number: `V-NX-${runId.slice(0, 4)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            items: [],
          },
        },
      ],
    })
    expect(
      openCorrVisit.data.every((r: { status: string }) => r.status === 'ok'),
    ).toBe(true)

    const pOpen500 = randomUUID()
    const pOpenZero = randomUUID()
    const pOpenMomo = randomUUID()
    const pClosed500 = randomUUID()
    const pClosedZero = randomUUID()
    const pClosedMomo = randomUUID()

    const mkPay = (id: string, num: string) => ({
      op_id: randomUUID(),
      type: 'payment.record',
      device_id: dev2Id,
      created_at: new Date().toISOString(),
      payload: {
        id,
        visit_id: visitCorrId,
        receipt_number: `CR-${num}-${runId.slice(0, 3)}`,
        kind: 'payment',
        method: 'cash',
        amount: 5000,
        reference: null,
        taken_at: new Date().toISOString(),
      },
    })
    await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        mkPay(pOpen500, 'O1'),
        mkPay(pOpenZero, 'O2'),
        mkPay(pOpenMomo, 'O3'),
        mkPay(pClosed500, 'C1'),
        mkPay(pClosedZero, 'C2'),
        mkPay(pClosedMomo, 'C3'),
      ],
    })

    // Open corrections before closing
    const oc1Neg = randomUUID()
    const oc1Pos = randomUUID()
    const oc2Neg = randomUUID()
    const oc3Neg = randomUUID()
    const oc3Pos = randomUUID()
    await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pOpen500,
            correction_payment_id: oc1Neg,
            correction_receipt_number: `OC1N-${runId.slice(0, 4)}`,
            new_payment_id: oc1Pos,
            new_receipt_number: `OC1P-${runId.slice(0, 4)}`,
            new_method: 'cash',
            new_amount: 500,
            new_reference: null,
            reason: '5000 to 500',
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pOpenZero,
            correction_payment_id: oc2Neg,
            correction_receipt_number: `OC2N-${runId.slice(0, 4)}`,
            new_payment_id: null,
            new_receipt_number: null,
            new_method: '',
            new_amount: 0,
            new_reference: null,
            reason: '5000 to 0',
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pOpenMomo,
            correction_payment_id: oc3Neg,
            correction_receipt_number: `OC3N-${runId.slice(0, 4)}`,
            new_payment_id: oc3Pos,
            new_receipt_number: `OC3P-${runId.slice(0, 4)}`,
            new_method: 'mtn_momo',
            new_amount: 5000,
            new_reference: 'MOMO-C',
            reason: 'Cash to MoMo',
          },
        },
      ],
    })

    // Close day 1 for cashier2/dev2:
    // Expected cash = (5000 - 3000 - 3000) [overpaid+2 refunds] + 500 [O1] + 0 [O2] + 0 [O3] + 15000 [C1+C2+C3] = 14500
    // Expected mtn_momo = 5000
    const closing1Id = randomUUID()
    const close1Res = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'cash.close',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: closing1Id,
            closed_at: new Date().toISOString(),
            counted_cash: 14500,
            note: 'Closing 1',
            payment_ids: [
              payDev2Id,
              refAId,
              refBId,
              pOpen500,
              oc1Neg,
              oc1Pos,
              pOpenZero,
              oc2Neg,
              pOpenMomo,
              oc3Neg,
              oc3Pos,
              pClosed500,
              pClosedZero,
              pClosedMomo,
            ],
          },
        },
      ],
    })
    expect(close1Res.data[0].status).toBe('ok')
    const { data: cc1Before } = await adminClient
      .from('cash_closings')
      .select('expected_by_method, corrections_by_method, difference')
      .eq('id', closing1Id)
      .single()
    expect(cc1Before!.expected_by_method).toEqual({
      cash: 14500,
      mtn_momo: 5000,
    })
    expect(cc1Before!.corrections_by_method).toEqual({})
    expect(cc1Before!.difference).toBe(0)

    // Second closing of already-closed payment refused
    const dblClose = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'cash.close',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            closed_at: new Date().toISOString(),
            counted_cash: 0,
            note: null,
            payment_ids: [pClosed500],
          },
        },
      ],
    })
    expect(dblClose.data[0].reason).toBe('payment_already_closed')

    // Closed corrections (5000->500, 5000->0, Cash->MoMo) + new payment after closing
    const cc1n = randomUUID()
    const cc1p = randomUUID()
    const cc2n = randomUUID()
    const cc3n = randomUUID()
    const cc3p = randomUUID()
    const pAfterClose = randomUUID()
    await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pClosed500,
            correction_payment_id: cc1n,
            correction_receipt_number: `CC1N-${runId.slice(0, 4)}`,
            new_payment_id: cc1p,
            new_receipt_number: `CC1P-${runId.slice(0, 4)}`,
            new_method: 'cash',
            new_amount: 500,
            new_reference: null,
            reason: 'Closed 5000 to 500',
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pClosedZero,
            correction_payment_id: cc2n,
            correction_receipt_number: `CC2N-${runId.slice(0, 4)}`,
            new_payment_id: null,
            new_receipt_number: null,
            new_method: '',
            new_amount: 0,
            new_reference: null,
            reason: 'Closed 5000 to 0',
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.correct',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            visit_id: visitCorrId,
            corrects_payment_id: pClosedMomo,
            correction_payment_id: cc3n,
            correction_receipt_number: `CC3N-${runId.slice(0, 4)}`,
            new_payment_id: cc3p,
            new_receipt_number: `CC3P-${runId.slice(0, 4)}`,
            new_method: 'mtn_momo',
            new_amount: 5000,
            new_reference: 'MOMO-CL',
            reason: 'Closed Cash to MoMo',
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: pAfterClose,
            visit_id: visitNextCloseId,
            receipt_number: `AC-${runId.slice(0, 4)}`,
            kind: 'payment',
            method: 'cash',
            amount: 2000,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })

    const closing2Id = randomUUID()
    const close2Res = await cashier2.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'cash.close',
          device_id: dev2Id,
          created_at: new Date().toISOString(),
          payload: {
            id: closing2Id,
            closed_at: new Date().toISOString(),
            counted_cash: 2000,
            note: 'Closing 2',
            payment_ids: [cc1n, cc1p, cc2n, cc3n, cc3p, pAfterClose],
          },
        },
      ],
    })
    expect(close2Res.data[0].status).toBe('ok')

    // Old closing MUST remain unchanged!
    const { data: cc1After } = await adminClient
      .from('cash_closings')
      .select('expected_by_method, corrections_by_method, difference')
      .eq('id', closing1Id)
      .single()
    expect(cc1After).toEqual(cc1Before)

    // New closing: expected cash = 2000 (after close payment only!), corrections_by_method = { cash: -14500, mtn_momo: 5000 }
    const { data: cc2 } = await adminClient
      .from('cash_closings')
      .select('expected_by_method, corrections_by_method, difference')
      .eq('id', closing2Id)
      .single()
    expect(cc2!.expected_by_method).toEqual({ cash: 2000 })
    expect(cc2!.corrections_by_method).toEqual({ cash: -14500, mtn_momo: 5000 })
    expect(cc2!.difference).toBe(0)

    // 4. Exhaustive role permission matrix + cross-hospital visit/payment isolation
    const restrictedOps = [
      'visit.move',
      'bill.add_items',
      'bill.cancel_item',
      'bill.set_price',
      'payment.record',
      'payment.refund',
      'payment.correct',
      'cash.close',
    ]
    const pharmAllowedBillOps = new Set(['bill.add_items', 'bill.cancel_item'])
    for (const actor of [pharm, store, viewer]) {
      for (const opType of restrictedOps) {
        if (actor === pharm && pharmAllowedBillOps.has(opType)) continue
        const res = await actor.client.rpc('push_ops', {
          p_hospital_code: clinicACode,
          p_sent_at: new Date().toISOString(),
          p_ops: [
            {
              op_id: randomUUID(),
              type: opType,
              device_id: clinicADeviceId,
              created_at: new Date().toISOString(),
              payload: {},
            },
          ],
        })
        expect(res.data[0].reason).toBe('forbidden_role')
      }
    }
    // Storekeeper/Viewer refused non-emergency visit.open (Pharmacist may open one under Item 10)
    for (const actor of [store, viewer]) {
      const nonEmOpen = await actor.client.rpc('push_ops', {
        p_hospital_code: clinicACode,
        p_sent_at: new Date().toISOString(),
        p_ops: [
          {
            op_id: randomUUID(),
            type: 'visit.open',
            device_id: clinicADeviceId,
            created_at: new Date().toISOString(),
            payload: {
              id: randomUUID(),
              patient_id: ptId,
              visit_number: `V-NO-${randomUUID().slice(0, 4)}`,
              opened_at: new Date().toISOString(),
              is_walk_in: false,
              buyer_name: null,
              is_emergency: false,
              items: [],
            },
          },
        ],
      })
      expect(nonEmOpen.data[0].reason).toBe('forbidden_role')
    }
    // Cashier cannot set price
    const cashierSetPrice = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'bill.set_price',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: { bill_item_id: randomUUID(), unit_price: 1000 },
        },
      ],
    })
    expect(cashierSetPrice.data[0].reason).toBe('forbidden_role')

    // Hospital B cashier cannot touch Hospital A visits or payments
    const cashierB = await (async () => {
      const adminB = await signInStaff(adminBCreds.email, adminBCreds.password)
      const pwd = `Pass-CB-${runId}!`
      await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminB.token}`,
          'X-Hospital-Code': clinicBCode,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'create',
          username: 'cbmat',
          full_name: 'Cashier B Matrix',
          roles: ['cashier'],
          password: pwd,
        }),
      })
      const email = `cbmat.${clinicBCode}@${STAFF_EMAIL_DOMAIN}`
      const s1 = await signInStaff(email, pwd)
      const realPwd = `Real-CB-${runId}!`
      await unlockOwnPassword(clinicBCode, s1.token, pwd, realPwd)
      const s2 = await signInStaff(email, realPwd)
      const { data: devB } = await s2.client.rpc('register_device', {
        p_hospital_code: clinicBCode,
        p_label: `CB Dev ${runId}`,
        p_department: 'cashier',
      })
      return { client: s2.client, deviceId: (devB as { id: string }).id }
    })()

    const crossVisit = await cashierB.client.rpc('push_ops', {
      p_hospital_code: clinicBCode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: cashierB.deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitOverpaidId,
            receipt_number: `CBX-${runId.slice(0, 4)}`,
            kind: 'payment',
            method: 'cash',
            amount: 500,
            reference: null,
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(crossVisit.data[0].reason).toBe('clinic_conflict')

    const crossPayment = await cashierB.client.rpc('push_ops', {
      p_hospital_code: clinicBCode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: cashierB.deviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitOverpaidId,
            corrects_payment_id: payDev1Id,
            receipt_number: `CBR-${runId.slice(0, 4)}`,
            amount: 500,
            reason: 'Cross clinic attempt',
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(crossPayment.data[0].reason).toBe('clinic_conflict')
  })

  it('Stage 4 PR #5 fixes: renamed product unit is accepted and payment.refund honors chosen method', async () => {
    const adminA = await signInStaff(adminACreds.email, adminACreds.password)
    const cashierAInit = await signInStaff(
      cashierACreds.email,
      cashierACreds.password,
    )
    const { data: cRow } = await adminClient
      .from('staff')
      .select('must_change_password')
      .eq('user_id', cashierAInit.userId)
      .single()
    let cashierA = cashierAInit
    if (cRow?.must_change_password) {
      const nextPwd = `CashierPr5-${runId}!`
      await unlockOwnPassword(
        clinicACode,
        cashierAInit.token,
        cashierACreds.password,
        nextPwd,
      )
      cashierACreds.password = nextPwd
      cashierA = await signInStaff(cashierACreds.email, cashierACreds.password)
    }

    // Point 5: create product with unit "tablet", then rename unit to "comprimé", then bill old "tablet"
    const prodId = randomUUID()
    const unitId = randomUUID()
    const ptId = randomUUID()
    const visitId = randomUUID()
    const itemId = randomUUID()
    const payId = randomUUID()
    const refundId = randomUUID()

    const r1 = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: prodId,
            name: 'Paracetamol PR5',
            strength: '500 mg',
            form: 'tablet',
            category: 'analgesics',
            smallest_unit_name: 'tablet',
            low_stock_level: 10,
            active: true,
            units: [
              {
                id: unitId,
                name: 'tablet',
                size: 1,
                selling_price: 200,
                active: true,
              },
            ],
          },
        },
      ],
    })
    expect(r1.data[0].status).toBe('ok')

    const rRename = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'product.save',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: prodId,
            name: 'Paracetamol PR5',
            strength: '500 mg',
            form: 'tablet',
            category: 'analgesics',
            smallest_unit_name: 'comprimé',
            low_stock_level: 10,
            active: true,
            units: [
              {
                id: unitId,
                name: 'comprimé',
                size: 1,
                selling_price: 200,
                active: true,
              },
            ],
          },
        },
      ],
    })
    expect(rRename.data[0].status).toBe('ok')

    const rBill = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'patient.create',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: ptId,
            patient_number: `P-PR5-${runId.slice(0, 3)}`,
            full_name: 'PR5 Unit Patient',
            phone: null,
            sex: 'female',
            birth_date: null,
            birth_date_is_estimated: false,
            is_unknown_patient: false,
            address: null,
            next_of_kin: null,
          },
        },
        {
          op_id: randomUUID(),
          type: 'visit.open',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: visitId,
            patient_id: ptId,
            visit_number: `V-PR5-${runId.slice(0, 3)}`,
            opened_at: new Date().toISOString(),
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
            items: [
              {
                id: itemId,
                kind: 'product',
                service_id: null,
                product_id: prodId,
                name: 'Paracetamol PR5',
                unit_name: 'tablet',
                unit_size: 1,
                quantity: 25,
                unit_price: 200,
                amount: 5000,
                given_at: null,
              },
            ],
          },
        },
      ],
    })
    expect(rBill.data[0].status).toBe('ok')
    expect(rBill.data[1].status).toBe('ok')

    // Point 6: pay 5,000 by MTN MoMo, refund 1,000 with cash; invalid refund method refused
    const rPay = await cashierA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_sent_at: new Date().toISOString(),
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'payment.record',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: payId,
            visit_id: visitId,
            receipt_number: `PR5-P-${runId.slice(0, 3)}`,
            kind: 'payment',
            method: 'mtn_momo',
            amount: 5000,
            reference: 'MOMO-PR5',
            taken_at: new Date().toISOString(),
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            visit_id: visitId,
            corrects_payment_id: payId,
            receipt_number: `PR5-RB-${runId.slice(0, 3)}`,
            method: 'bitcoin',
            amount: 1000,
            reason: 'Bad method',
            taken_at: new Date().toISOString(),
          },
        },
        {
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: clinicADeviceId,
          created_at: new Date().toISOString(),
          payload: {
            id: refundId,
            visit_id: visitId,
            corrects_payment_id: payId,
            receipt_number: `PR5-R-${runId.slice(0, 3)}`,
            method: 'cash',
            amount: 1000,
            reason: 'Returned in cash',
            taken_at: new Date().toISOString(),
          },
        },
      ],
    })
    expect(rPay.data[0].status).toBe('ok')
    expect(rPay.data[1].status).toBe('rejected')
    expect(rPay.data[1].reason).toBe('invalid_payment_method')
    expect(rPay.data[2].status).toBe('ok')

    const { data: refRow } = await adminClient
      .from('payments')
      .select('method, amount')
      .eq('id', refundId)
      .single()
    expect(refRow).toEqual({ method: 'cash', amount: -1000 })
  })
})
