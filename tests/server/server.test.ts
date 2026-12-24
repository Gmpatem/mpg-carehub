import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALL_ACTIONS, ROLE_PERMISSIONS, ROLES } from '@/rules/permissions'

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

async function makeSignedInClient(email: string, password: string) {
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

function buildTinySolidPng(width: number, height: number): Uint8Array {
  // Minimal valid 8-bit grayscale PNG using uncompressed zlib stored blocks
  const rowSize = width + 1
  const raw = new Uint8Array(rowSize * height)
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0
    raw.fill(200, y * rowSize + 1, (y + 1) * rowSize)
  }

  // Wrap raw in deflate stored block(s) inside zlib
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

describe('Live Supabase server, Edge Functions, Realtime, scripts, and scale plan', () => {
  const createdClinicCodes: string[] = []
  const runId = randomUUID().slice(0, 8)
  const clinicACode = `srv-a-${runId}`
  const clinicBCode = `srv-b-${runId}`
  let adminClient: SupabaseClient

  let clinicAId = ''
  let adminACreds = { email: '', password: '' }
  let adminBCreds = { email: '', password: '' }
  let cashierACreds = { email: '', password: '' }

  beforeAll(async () => {
    expect(PUBLISHABLE_KEY).toBeTruthy()
    expect(SECRET_KEY).toBeTruthy()
    adminClient = makeAdminClient()

    // Create Hospital A & Hospital B cleanly via scripts/create-hospital.mjs
    for (const [code, name, outTarget] of [
      [clinicACode, 'Server Test Hospital A', 'A'],
      [clinicBCode, 'Server Test Hospital B', 'B'],
    ] as const) {
      createdClinicCodes.push(code)
      const stdout = execFileSync(
        'node',
        [
          'scripts/create-hospital.mjs',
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
      const creds = {
        email: `${userMatch[1].trim()}.${code}@${STAFF_EMAIL_DOMAIN}`,
        password: passMatch[1].trim(),
      }
      if (outTarget === 'A') adminACreds = creds
      else adminBCreds = creds
    }

    const { data: ca } = await adminClient
      .from('clinics')
      .select('id')
      .eq('code', clinicACode)
      .single()
    clinicAId = ca!.id

    // Create Cashier A through staff-admin Edge Function
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )
    const cashierPassword = 'CashierPass#2026'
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
        password: cashierPassword,
        roles: ['cashier'],
      }),
    })
    expect(res.status).toBe(201)
    cashierACreds = {
      email: `cashiera.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      password: cashierPassword,
    }
  })

  afterAll(async () => {
    for (const code of createdClinicCodes) {
      try {
        execFileSync(
          'node',
          ['scripts/sample-hospital.mjs', '--mode', 'remove', '--code', code],
          {
            stdio: 'pipe',
          },
        )
      } catch {
        // Ignore cleanup errors for partial test clinics
      }
    }
  })

  it('matches src/rules/permissions.ts against database roles and role_permissions', async () => {
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )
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
      const tsForRole = [...ROLE_PERMISSIONS[role]].sort()
      expect(dbForRole).toEqual(tsForRole)
    }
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
    const cashierA = await makeSignedInClient(
      cashierACreds.email,
      cashierACreds.password,
    )
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )

    // 1. Concurrent identical op_id -> single change & identical response
    const dupOpId = randomUUID()
    const dupPatientId = randomUUID()
    const dupOp = [
      {
        op_id: dupOpId,
        type: 'patient.create',
        device_id: null,
        created_at: new Date().toISOString(),
        payload: {
          id: dupPatientId,
          patient_number: 'P-CONC-1',
          full_name: 'Concurrent Patient',
          sex: 'male',
        },
      },
    ]
    const [r1, r2] = await Promise.all([
      cashierA.client.rpc('push_ops', {
        p_hospital_code: clinicACode,
        p_ops: dupOp,
      }),
      cashierA.client.rpc('push_ops', {
        p_hospital_code: clinicACode,
        p_ops: dupOp,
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

    // 2. 20 concurrent ops from two staff while reader reads page by page (limit=4)
    const patientOps = Array.from({ length: 10 }, (_, idx) => ({
      op_id: randomUUID(),
      type: 'patient.create',
      device_id: null,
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
      device_id: null,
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

    const pushPromise = Promise.all([
      ...patientOps.map((op) =>
        cashierA.client.rpc('push_ops', {
          p_hospital_code: clinicACode,
          p_ops: [op],
        }),
      ),
      ...serviceOps.map((op) =>
        adminA.client.rpc('push_ops', {
          p_hospital_code: clinicACode,
          p_ops: [op],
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

    // Drain any remaining pages cleanly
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
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )
    const cashierA = await makeSignedInClient(
      cashierACreds.email,
      cashierACreds.password,
    )
    const adminB = await makeSignedInClient(
      adminBCreds.email,
      adminBCreds.password,
    )

    // Create a second active staff member A2 to deactivate during this test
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
      }),
    })
    expect(a2Res.status).toBe(201)
    const a2StaffId = ((await a2Res.json()) as { staff: { id: string } }).staff
      .id
    const staffA2 = await makeSignedInClient(
      `tempa2.${clinicACode}@${STAFF_EMAIL_DOMAIN}`,
      a2Pw,
    )

    // Connect Cashier A1 & Staff A2 to private clinic channel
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

    // Browser try send on private channel must fail / not deliver seq 99999
    await chCashier.send({
      type: 'broadcast',
      event: 'clinic_change',
      payload: { seq: 99999 },
    })
    await new Promise((r) => setTimeout(r, 150))
    expect(receivedSeqs).not.toContain(99999)

    // Hospital B admin trying to listen on Hospital A private channel is refused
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

    // Push an op -> Cashier A1 receives ONLY { seq } broadcast
    const { data: pushData } = await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'service.save',
          device_id: null,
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
    })
    const expectedSeq = Number(pushData[0].seq)

    await expect
      .poll(() => receivedSeqs.includes(expectedSeq), { timeout: 5000 })
      .toBe(true)

    // Deactivate A2 via staff-admin while holding still-valid JWT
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

    // A2's next RPC fails immediately
    const afterDeactRpc = await staffA2.client.rpc('pull_changes', {
      p_hospital_code: clinicACode,
      p_since_seq: 0,
      p_limit: 10,
    })
    expect(afterDeactRpc.error).not.toBeNull()

    // A2 reconnecting to private Realtime channel is refused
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

  it('validates staff-admin passwords >= 8, cross-hospital isolation, and last active Admin guard', async () => {
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )
    const cashierA = await makeSignedInClient(
      cashierACreds.email,
      cashierACreds.password,
    )

    // Non-admin refused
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

    // Short password (<8) refused
    const shortPwRes = await fetch(`${SUPABASE_URL}/functions/v1/staff-admin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'create',
        full_name: 'Short Pw',
        username: 'shortpw',
        password: '1234567',
        roles: ['cashier'],
      }),
    })
    expect(shortPwRes.status).toBe(400)

    // Admin A calling for hospital B refused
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

    // Cannot remove or deactivate the last active Admin of clinic A
    const { data: adminStaffRow } = await adminClient
      .from('staff')
      .select('id')
      .eq('clinic_id', clinicAId)
      .contains('roles', ['admin'])
      .eq('active', true)
      .single()

    const lastAdminDeact = await fetch(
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
          staff_id: adminStaffRow!.id,
        }),
      },
    )
    expect(lastAdminDeact.status).toBe(400)

    const lastAdminRoleDrop = await fetch(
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
          staff_id: adminStaffRow!.id,
          roles: ['viewer'],
        }),
      },
    )
    expect(lastAdminRoleDrop.status).toBe(400)
  })

  it('publishes public brand files with exact PNG validation, full app URLs, and cross-hospital protection', async () => {
    const adminA = await makeSignedInClient(
      adminACreds.email,
      adminACreds.password,
    )
    const adminB = await makeSignedInClient(
      adminBCreds.email,
      adminBCreds.password,
    )

    // Verify public read of both hospitals' brand files created by create-hospital script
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
      icons: Array<{ src: string; sizes: string }>
    }

    expect(brandAJson.code).toBe(clinicACode)
    expect(brandAJson.colour).toBe('blue')
    expect(brandAJson.icon192).toContain(
      `/storage/v1/object/public/brand/${clinicACode}/icon-192-`,
    )
    expect(manifestAJson.id).toBe(`${APP_URL}/h/${clinicACode}/`)
    expect(manifestAJson.start_url).toBe(`${APP_URL}/h/${clinicACode}/`)
    expect(manifestAJson.scope).toBe(`${APP_URL}/h/${clinicACode}/`)

    const iconRes = await fetch(brandAJson.icon192)
    expect(iconRes.status).toBe(200)
    expect(iconRes.headers.get('content-type')).toContain('image/png')

    // Wrong PNG dimensions refused
    const badForm = new FormData()
    badForm.append(
      'icon192',
      new Blob([buildTinySolidPng(64, 64)], { type: 'image/png' }),
      'bad.png',
    )
    badForm.append(
      'icon512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      '512.png',
    )
    badForm.append(
      'iconMaskable512',
      new Blob([buildTinySolidPng(512, 512)], { type: 'image/png' }),
      'm.png',
    )

    const badPngRes = await fetch(`${SUPABASE_URL}/functions/v1/brand-files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
      },
      body: badForm,
    })
    expect(badPngRes.status).toBe(400)

    // Admin B cannot write Admin A's brand files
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

    // Valid clinic.save + brand-files upload creates new icon filenames while preserving manifest id
    const saveLogoPng = `data:image/png;base64,${Buffer.from(buildTinySolidPng(64, 64)).toString('base64')}`
    await adminA.client.rpc('push_ops', {
      p_hospital_code: clinicACode,
      p_ops: [
        {
          op_id: randomUUID(),
          type: 'clinic.save',
          device_id: null,
          created_at: new Date().toISOString(),
          payload: {
            name: 'Server Test Hospital A Renamed',
            short_name: 'Hosp A2',
            logo: saveLogoPng,
            main_colour: 'teal',
            paper_width: '80',
            default_language: 'fr',
            unpaid_dispensing: 'warn',
            room_charge_rule: 'per_night',
            expiry_warning_days: 90,
          },
        },
      ],
    })

    const uploadRes = await fetch(`${SUPABASE_URL}/functions/v1/brand-files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminA.token}`,
        'X-Hospital-Code': clinicACode,
      },
      body: goodForm,
    })
    expect(uploadRes.status).toBe(200)
    const uploadJson = (await uploadRes.json()) as {
      brand: { icon192: string; logo: string; seq: number }
    }
    expect(uploadJson.brand.icon192).not.toBe(brandAJson.icon192)
    expect(uploadJson.brand.logo).toContain(
      `/storage/v1/object/public/brand/${clinicACode}/logo-`,
    )

    const updatedManifestRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/public/brand/${clinicACode}/manifest.webmanifest`,
    )
    const updatedManifest = (await updatedManifestRes.json()) as { id: string }
    expect(updatedManifest.id).toBe(manifestAJson.id)
  })

  it('uses an index scan on 20,000 patients in pull_changes', async () => {
    const benchCode = `srv-bench-${runId}`
    createdClinicCodes.push(benchCode)

    const { data: cData, error: cErr } = await adminClient
      .from('clinics')
      .insert({
        code: benchCode,
        name: 'Benchmark Hospital',
        short_name: 'Bench',
      })
      .select('id')
      .single()
    expect(cErr).toBeNull()

    const { data: uData } = await adminClient.auth.admin.createUser({
      email: `bench.${benchCode}@${STAFF_EMAIL_DOMAIN}`,
      password: 'BenchPassword#2026',
      email_confirm: true,
    })
    await adminClient.from('staff').insert({
      clinic_id: cData!.id,
      user_id: uData.user!.id,
      full_name: 'Bench Admin',
      username: 'benchadmin',
      roles: ['admin'],
      active: true,
      seq: 1,
    })

    const { error: seedErr } = await adminClient.rpc(
      'mpg_seed_sample_hospital',
      {
        p_clinic_id: cData!.id,
        p_patient_count: 20000,
        p_visit_count: 500,
        p_item_count: 500,
        p_payment_count: 200,
        p_product_count: 50,
      },
    )
    expect(seedErr).toBeNull()

    const { data: planLines, error: planErr } = await adminClient.rpc(
      'mpg_explain_patient_pull_plan',
      {
        p_clinic_id: cData!.id,
        p_since_seq: 10000,
      },
    )
    expect(planErr).toBeNull()
    const planText = (planLines as string[]).join('\n')
    console.log('\n--- 20,000 Patients Pull Query Plan ---\n' + planText + '\n')

    expect(planText).toContain('Index Scan')
    expect(planText).toContain('patients_clinic_id_seq_idx')
    expect(planText).not.toContain('Seq Scan on patients')
  })

  it('refuses remote targets by default in MPG scripts and runs reset-only-admin, mark-restored, and sample-hospital cleanly', async () => {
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

    const resetOut = execFileSync(
      'node',
      ['scripts/reset-only-admin.mjs', '--code', clinicACode],
      { encoding: 'utf8' },
    )
    expect(resetOut).toContain('Activity log op_id:')

    const restoreOut = execFileSync(
      'node',
      ['scripts/mark-restored.mjs', '--code', clinicACode],
      { encoding: 'utf8' },
    )
    expect(restoreOut).toContain(`${clinicACode}: data_version=2`)

    const sampleCode = `srv-sm-${runId}`
    createdClinicCodes.push(sampleCode)
    const sampleOut = execFileSync(
      'node',
      ['scripts/sample-hospital.mjs', '--mode', 'small', '--code', sampleCode],
      { encoding: 'utf8' },
    )
    expect(sampleOut).toContain(`Small sample hospital created: ${sampleCode}`)

    const removeOut = execFileSync(
      'node',
      ['scripts/sample-hospital.mjs', '--mode', 'remove', '--code', sampleCode],
      { encoding: 'utf8' },
    )
    expect(removeOut).toContain(`Removed sample hospital "${sampleCode}"`)
  })
})
