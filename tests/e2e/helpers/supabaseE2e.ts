import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, type Locator, type Page } from '@playwright/test'

function loadEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!existsSync(filePath)) return out
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    let val = line.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    out[line.slice(0, eq).trim()] = val
  }
  return out
}

export function getE2eSupabaseConfig() {
  const scriptsEnv = loadEnvFile(path.resolve('.env.scripts.local'))
  const localEnv = loadEnvFile(path.resolve('.env.local'))
  const supabaseUrl = (
    process.env.SUPABASE_URL ||
    scriptsEnv.SUPABASE_URL ||
    localEnv.VITE_SUPABASE_URL ||
    'http://127.0.0.1:54321'
  )
    .trim()
    .replace(/\/+$/, '')
  const secretKey = (
    process.env.SUPABASE_SECRET_KEY ||
    scriptsEnv.SUPABASE_SECRET_KEY ||
    ''
  ).trim()
  const publishableKey = (
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    scriptsEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
    localEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim()
  const staffEmailDomain = (
    process.env.STAFF_EMAIL_DOMAIN ||
    scriptsEnv.STAFF_EMAIL_DOMAIN ||
    localEnv.VITE_STAFF_EMAIL_DOMAIN ||
    'staff.mpgcarehub.local'
  ).trim()

  return {
    supabaseUrl,
    secretKey,
    publishableKey,
    staffEmailDomain,
  }
}

export function makeE2eAdminClient(): SupabaseClient {
  const cfg = getE2eSupabaseConfig()
  return createClient(cfg.supabaseUrl, cfg.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function makeE2ePublishableClient(): SupabaseClient {
  const cfg = getE2eSupabaseConfig()
  return createClient(cfg.supabaseUrl, cfg.publishableKey || cfg.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  const crcInput = Buffer.concat([typeBuf, Buffer.from(data)])
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, Buffer.from(data), crcBuf])
}

export function createSolidPngBuffer(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [11, 110, 110],
): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB color type
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowSize = 1 + width * 3
  const raw = Buffer.alloc(rowSize * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowSize
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3
      raw[px] = rgb[0]
      raw[px + 1] = rgb[1]
      raw[px + 2] = rgb[2]
    }
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

export function createSolidPngDataUrl(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [31, 95, 168],
): string {
  return `data:image/png;base64,${createSolidPngBuffer(width, height, rgb).toString('base64')}`
}

export interface E2eStaffSpec {
  username: string
  full_name: string
  roles: string[]
  password?: string
  must_change_password?: boolean
}

export interface E2eHospitalResult {
  clinicId: string
  code: string
  staff: Array<{
    staffId: string
    userId: string
    username: string
    email: string
    password: string
    full_name: string
    roles: string[]
  }>
}

export async function deleteE2eHospital(code: string): Promise<void> {
  const adminClient = makeE2eAdminClient()
  const { data: existing } = await adminClient
    .from('clinics')
    .select('id, is_sample, staff(user_id)')
    .eq('code', code)
    .maybeSingle()

  if (!existing || !existing.is_sample) return

  const userIds = Array.isArray(existing.staff)
    ? (existing.staff as Array<{ user_id: string }>)
        .map((s) => s.user_id)
        .filter(Boolean)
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
}

export async function createE2eHospital(options: {
  code: string
  name: string
  shortName: string
  colour?: 'teal' | 'blue' | 'green' | 'purple' | 'plum' | 'slate'
  logoDataUrl?: string | null
  modules?: string[]
  staffSpecs?: E2eStaffSpec[]
}): Promise<E2eHospitalResult> {
  const cfg = getE2eSupabaseConfig()
  const adminClient = makeE2eAdminClient()
  await deleteE2eHospital(options.code)

  const clinicId = randomUUID()
  const colour = options.colour ?? 'teal'
  const modules = options.modules ?? [
    'cashier',
    'patients',
    'pharmacy',
    'inventory',
    'reports',
    'settings',
  ]

  const { error: clinicErr } = await adminClient.from('clinics').insert({
    id: clinicId,
    code: options.code,
    name: options.name,
    short_name: options.shortName,
    is_sample: true,
    logo: options.logoDataUrl ?? null,
    main_colour: colour,
    phone: '+237 600 000 100',
    address: 'Test Clinic Road',
    receipt_footer: 'Test data',
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash', 'mtn_momo', 'orange_money'],
    modules,
    payment_status: 'active',
    data_version: 1,
    last_seq: 1,
    seq: 1,
  })
  if (clinicErr) throw clinicErr

  const specs = options.staffSpecs ?? [
    {
      username: 'admin',
      full_name: 'Helen Mbua',
      roles: ['admin'],
      must_change_password: false,
    },
    {
      username: 'cashier1',
      full_name: 'Grace Ndi',
      roles: ['cashier'],
      must_change_password: false,
    },
    {
      username: 'cashier2',
      full_name: 'Daniel Fon',
      roles: ['cashier'],
      must_change_password: false,
    },
  ]

  const createdStaff: E2eHospitalResult['staff'] = []
  let adminEmail = ''
  let adminPassword = ''

  for (const spec of specs) {
    const password = spec.password ?? `Pass#${randomUUID().slice(0, 8)}`
    const email = `${spec.username}.${options.code}@${cfg.staffEmailDomain}`
    const { data: authData, error: authErr } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username: spec.username },
      })
    if (authErr || !authData?.user) {
      throw new Error(`createUser ${spec.username} failed: ${authErr?.message}`)
    }
    const staffId = randomUUID()
    const { error: staffErr } = await adminClient.from('staff').insert({
      id: staffId,
      clinic_id: clinicId,
      user_id: authData.user.id,
      full_name: spec.full_name,
      username: spec.username,
      roles: spec.roles,
      active: true,
      must_change_password: Boolean(spec.must_change_password),
      seq: 1,
    })
    if (staffErr) throw staffErr

    createdStaff.push({
      staffId,
      userId: authData.user.id,
      username: spec.username,
      email,
      password,
      full_name: spec.full_name,
      roles: spec.roles,
    })

    if (spec.roles.includes('admin') && !adminEmail) {
      adminEmail = email
      adminPassword = password
    }
  }

  if (!adminEmail) {
    const tempAdminPw = `Tmp#${randomUUID().slice(0, 8)}`
    const email = `brandadmin.${options.code}@${cfg.staffEmailDomain}`
    const { data: authData, error: authErr } =
      await adminClient.auth.admin.createUser({
        email,
        password: tempAdminPw,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username: 'brandadmin' },
      })
    if (authErr || !authData?.user) throw authErr
    await adminClient.from('staff').insert({
      id: randomUUID(),
      clinic_id: clinicId,
      user_id: authData.user.id,
      full_name: 'Brand Admin',
      username: 'brandadmin',
      roles: ['admin'],
      active: true,
      must_change_password: false,
      seq: 1,
    })
    adminEmail = email
    adminPassword = tempAdminPw
  }

  const pubClient = makeE2ePublishableClient()
  const { data: signInData, error: signInErr } =
    await pubClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPassword,
    })
  if (signInErr || !signInData.session) {
    throw new Error(`admin sign-in failed: ${signInErr?.message}`)
  }

  const rgb: readonly [number, number, number] =
    colour === 'blue'
      ? [31, 95, 168]
      : colour === 'green'
        ? [43, 110, 58]
        : [11, 110, 110]

  const form = new FormData()
  form.append(
    'icon192',
    new File(
      [new Uint8Array(createSolidPngBuffer(192, 192, rgb))],
      'icon-192.png',
      {
        type: 'image/png',
      },
    ),
  )
  form.append(
    'icon512',
    new File(
      [new Uint8Array(createSolidPngBuffer(512, 512, rgb))],
      'icon-512.png',
      {
        type: 'image/png',
      },
    ),
  )
  form.append(
    'iconMaskable512',
    new File(
      [new Uint8Array(createSolidPngBuffer(512, 512, rgb))],
      'icon-maskable-512.png',
      { type: 'image/png' },
    ),
  )

  const res = await fetch(`${cfg.supabaseUrl}/functions/v1/brand-files`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${signInData.session.access_token}`,
      'X-Hospital-Code': options.code,
    },
    body: form,
  })
  if (!res.ok) {
    throw new Error(`brand-files failed (${res.status}): ${await res.text()}`)
  }

  return {
    clinicId,
    code: options.code,
    staff: createdStaff,
  }
}

export async function typePin(page: Page, pin: string): Promise<void> {
  const input = page.locator('[data-slot="pin-field"] input').first()
  await expect(input).toBeVisible({ timeout: 15_000 })
  await input.click()
  await input.fill(pin)
}

export async function completeBrowserOnboarding(
  page: Page,
  params: {
    code: string
    username: string
    password: string
    newPassword?: string
    pin: string
    computerName?: string
  },
): Promise<void> {
  await page.goto(`/h/${params.code}/`)
  await expect(page.getByLabel('Username')).toBeVisible()
  await page.getByLabel('Username').fill(params.username)
  await page.getByLabel('Password').fill(params.password)
  await page.getByRole('button', { name: 'Log in' }).click()

  if (params.newPassword) {
    await expect(
      page.getByRole('heading', { name: 'Set your own password' }),
    ).toBeVisible()
    await page.getByLabel('New password').fill(params.newPassword)
    await page.getByLabel('Type it again').fill(params.newPassword)
    await page.getByRole('button', { name: 'Save password' }).click()
  }

  await expect(
    page.getByRole('heading', { name: 'Choose a PIN for this computer' }),
  ).toBeVisible()
  await typePin(page, params.pin)
  await expect(page.getByText('Type it again')).toBeVisible()
  const pinInputs = page.locator('[data-slot="pin-field"] input')
  await pinInputs.nth(1).fill(params.pin)

  await expect(
    page.getByRole('heading', { name: 'What is this computer mainly for?' }),
  ).toBeVisible()
  if (params.computerName) {
    await page.getByLabel('Name of this computer').fill(params.computerName)
  }
  await page
    .getByRole('button', { name: 'Continue without installing' })
    .click()

  await expect(
    page
      .getByRole('button', { name: 'Sign out' })
      .or(page.getByRole('button', { name: 'Menu' }))
      .first(),
  ).toBeVisible({
    timeout: 20_000,
  })

  // Every page is on the computer now, so it may go offline.
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return
    const wait = new Promise((resolve) => setTimeout(resolve, 10_000))
    await Promise.race([navigator.serviceWorker.ready, wait])
  })
}

/** Language is chosen in the menu behind the person's name. */
export async function chooseLanguage(
  page: Page,
  language: 'English' | 'Français',
): Promise<void> {
  const choice = page.getByRole('radio', { name: language })
  if (await choice.isVisible()) {
    await choice.click()
    return
  }
  await page
    .locator('[data-slot="side-menu"] button[data-side-part="footer-btn"]')
    .nth(1)
    .click()
  await choice.click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

export type SettingsSection =
  'Hospital' | 'Staff' | 'Services' | 'Drugs' | 'Prices' | 'Computers'

/** Settings are behind Administration in the menu of the Director. */
export async function openSettings(
  page: Page,
  section: SettingsSection = 'Hospital',
): Promise<void> {
  const catalog = section === 'Services' || section === 'Drugs'
  const link = page.getByRole('link', {
    name: catalog ? 'Services and drugs' : section,
    exact: true,
  })
  if (!(await link.isVisible())) {
    await page.getByRole('button', { name: 'Administration' }).click()
  }
  await link.click()
  await expect(link).toHaveAttribute('aria-current', 'page')
  if (catalog) {
    await page.getByRole('tab', { name: section, exact: true }).click()
  }
}

/** The list beside the record takes the whole page again. */
export async function closePatientRecord(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Patients' }).click()
  await expect(page.getByRole('heading', { name: 'Patients' })).toBeVisible()
}

/** The pop-up New patient over the Patients page. */
export async function openNewPatient(page: Page): Promise<Locator> {
  const popup = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'New patient' }) })
  if (!(await popup.isVisible())) {
    if (!(await page.getByRole('heading', { name: 'Patients' }).isVisible())) {
      await page.getByRole('link', { name: 'Patients' }).click()
      await expect(
        page.getByRole('heading', { name: 'Patients' }),
      ).toBeVisible()
    }
    await page.getByRole('button', { name: /New patient/ }).click()
    await expect(popup).toBeVisible()
  }
  return popup
}

/** Saves, also when the pop-up first asks about a possible duplicate. */
export async function savePatientInPopup(popup: Locator): Promise<void> {
  // The look for duplicates runs 80 ms after the last key.
  await popup.page().waitForTimeout(150)
  await popup
    .getByRole('button', { name: /Save patient|Register new anyway/ })
    .click()
  await expect(popup).toBeHidden({ timeout: 15_000 })
}

export async function registerPatientViaUi(
  page: Page,
  params: {
    name: string
    sex?: 'Female' | 'Male'
    age?: string
    phone?: string
    returnToList?: boolean
  },
): Promise<void> {
  const popup = await openNewPatient(page)
  await popup.getByLabel('Full name').fill(params.name)
  if (params.phone) {
    await popup.getByLabel(/Phone/).fill(params.phone)
  }
  await popup
    .getByRole('radio', { name: params.sex ?? 'Female', exact: true })
    .click()
  await popup
    .getByRole('textbox', { name: 'Age', exact: true })
    .fill(params.age ?? '30')
  await savePatientInPopup(popup)
  await expect(page.getByRole('heading', { name: params.name })).toBeVisible({
    timeout: 15_000,
  })

  if (params.returnToList) {
    await closePatientRecord(page)
    await expect(page.getByRole('heading', { name: 'Patients' })).toBeVisible()
  }
}

export async function renamePatientViaUi(
  page: Page,
  params: {
    currentName: string
    newName: string
    returnToList?: boolean
  },
): Promise<void> {
  if (await page.getByRole('heading', { name: 'Patients' }).isVisible()) {
    await page
      .locator('tr', { hasText: params.currentName })
      .getByRole('button')
      .first()
      .click()
    await expect(
      page.getByRole('heading', { name: params.currentName }),
    ).toBeVisible()
  }
  await page.getByRole('button', { name: 'Edit details' }).click()
  await expect(
    page
      .getByRole('dialog')
      .getByRole('heading', { name: 'Edit patient details' }),
  ).toBeVisible()
  await page.getByRole('dialog').getByLabel('Full name').fill(params.newName)
  await page.getByRole('dialog').getByRole('button', { name: /Save/ }).click()
  await expect(page.getByRole('heading', { name: params.newName })).toBeVisible(
    { timeout: 15_000 },
  )
  if (params.returnToList) {
    await closePatientRecord(page)
    await expect(page.getByRole('heading', { name: 'Patients' })).toBeVisible()
  }
}

export async function dispatchPageScan(
  page: Page,
  options: {
    code: string
    layout?: 'qwerty' | 'azerty'
    ending?: 'Enter' | 'Tab' | 'none'
    intervalMs?: number
    startTimeMs?: number
    mutateFocusedInput?: boolean
  },
): Promise<void> {
  await page.evaluate((opts) => {
    const azertyDigits: Record<string, string> = {
      '0': 'à',
      '1': '&',
      '2': 'é',
      '3': '"',
      '4': "'",
      '5': '(',
      '6': '-',
      '7': 'è',
      '8': '_',
      '9': 'ç',
    }
    const keyToCode = (ch: string) => {
      if (/^[0-9]$/.test(ch)) return `Digit${ch}`
      if (/^[a-zA-Z]$/.test(ch)) return `Key${ch.toUpperCase()}`
      if (ch === ';') return 'Semicolon'
      if (ch === '?') return 'Slash'
      return ''
    }
    const target = document.activeElement ?? document.body
    const gap = opts.intervalMs ?? 10
    let ts =
      opts.startTimeMs ??
      Math.max(10, performance.now() - (opts.code.length + 1) * gap)
    const ending = opts.ending ?? 'Enter'
    const layout = opts.layout ?? 'qwerty'

    const fireKey = (key: string, code: string, t: number) => {
      const ev = new KeyboardEvent('keydown', {
        key,
        code,
        bubbles: true,
        cancelable: true,
      })
      Object.defineProperty(ev, 'timeStamp', { configurable: true, value: t })
      return target.dispatchEvent(ev)
    }

    for (const ch of opts.code) {
      const key =
        layout === 'azerty' && azertyDigits[ch] ? azertyDigits[ch] : ch
      const notCancelled = fireKey(key, keyToCode(ch), ts)
      if (
        notCancelled &&
        opts.mutateFocusedInput &&
        target instanceof HTMLInputElement
      ) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set
        setter?.call(target, `${target.value}${key}`)
        target.dispatchEvent(new Event('input', { bubbles: true }))
      }
      ts += gap
    }

    if (ending !== 'none') {
      fireKey(ending, ending, ts)
    }
  }, options)
}
