import { readFileSync, existsSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { chromium } from '@playwright/test'

export function loadScriptEnv(rootDir = process.cwd()) {
  const envPath = path.join(rootDir, '.env.scripts.local')
  if (!existsSync(envPath)) return

  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) continue
    const key = trimmed.slice(0, eqIndex).trim()
    let val = trimmed.slice(eqIndex + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (!process.env[key]) {
      process.env[key] = val
    }
  }
}

export function isLocalSupabaseUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  return (
    host === '127.0.0.1' ||
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]'
  )
}

export function requireScriptConfig(options = { requireAppAndDomain: true }) {
  loadScriptEnv()

  const supabaseUrl = (process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '')
  const secretKey = (process.env.SUPABASE_SECRET_KEY || '').trim()
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '')
  const staffEmailDomain = (process.env.STAFF_EMAIL_DOMAIN || '')
    .trim()
    .toLowerCase()
  const allowRemote =
    (process.env.ALLOW_REMOTE_SUPABASE || '').trim().toLowerCase() === 'true'

  if (!supabaseUrl) {
    throw new Error('Missing SUPABASE_URL in environment or .env.scripts.local')
  }
  if (!secretKey) {
    throw new Error(
      'Missing SUPABASE_SECRET_KEY in environment or .env.scripts.local',
    )
  }
  if (options.requireAppAndDomain) {
    if (!appUrl) {
      throw new Error('Missing APP_URL in environment or .env.scripts.local')
    }
    if (!staffEmailDomain) {
      throw new Error(
        'Missing STAFF_EMAIL_DOMAIN in environment or .env.scripts.local',
      )
    }
  }

  console.log(`Target Supabase: ${supabaseUrl}`)

  if (!isLocalSupabaseUrl(supabaseUrl) && !allowRemote) {
    throw new Error(
      `Refusing non-local Supabase target (${supabaseUrl}). Set ALLOW_REMOTE_SUPABASE=true only when intentionally updating a remote project.`,
    )
  }

  return {
    supabaseUrl,
    secretKey,
    appUrl,
    staffEmailDomain,
    allowRemote,
  }
}

export function createScriptAdminClient(config) {
  return createClient(config.supabaseUrl, config.secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

export function createScriptPublishableClient(config) {
  const pubKey = (
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    config.secretKey
  ).trim()
  return createClient(config.supabaseUrl, pubKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

const BRAND_COLOUR_MAIN_HEX = {
  teal: '#0b6e6e',
  blue: '#1f5fa8',
  green: '#2b6e3a',
  purple: '#65499f',
  plum: '#8c3563',
  slate: '#44586a',
}

export async function generateBrandIconsWithChromium({
  name,
  shortName,
  colour,
  logoDataUrl,
  rootDir = process.cwd(),
}) {
  const brandIconsPath = path.join(rootDir, 'src', 'lib', 'brandIcons.ts')
  const sourceTs = readFileSync(brandIconsPath, 'utf8')
  const strippedJs = stripTypeScriptTypes(sourceTs).replace(/\bexport\s+/g, '')

  const mainHex = BRAND_COLOUR_MAIN_HEX[colour] || BRAND_COLOUR_MAIN_HEX.teal
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const wrapperScript = `
      (() => {
        ${strippedJs}
        window.__renderHospitalBrandIcons = renderHospitalBrandIcons;
      })();
    `
    await page.addScriptTag({ content: wrapperScript })
    const result = await page.evaluate(
      async (input) => {
        const fn = window.__renderHospitalBrandIcons
        const icons = await fn(input)
        return {
          icon192: Array.from(icons.icon192),
          icon512: Array.from(icons.icon512),
          iconMaskable512: Array.from(icons.iconMaskable512),
        }
      },
      {
        name,
        shortName: shortName || name,
        mainHex,
        whiteHex: '#ffffff',
        logoDataUrl: logoDataUrl || null,
      },
    )

    return {
      icon192: new Uint8Array(result.icon192),
      icon512: new Uint8Array(result.icon512),
      iconMaskable512: new Uint8Array(result.iconMaskable512),
    }
  } finally {
    await browser.close()
  }
}

export async function publishBrandFilesAsAdmin({
  supabaseUrl,
  adminAccessToken,
  hospitalCode,
  icons,
}) {
  const form = new FormData()
  form.append(
    'icon192',
    new Blob([icons.icon192], { type: 'image/png' }),
    'icon-192.png',
  )
  form.append(
    'icon512',
    new Blob([icons.icon512], { type: 'image/png' }),
    'icon-512.png',
  )
  form.append(
    'iconMaskable512',
    new Blob([icons.iconMaskable512], { type: 'image/png' }),
    'icon-maskable-512.png',
  )

  const res = await fetch(`${supabaseUrl}/functions/v1/brand-files`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${adminAccessToken}`,
      'X-Hospital-Code': hospitalCode,
    },
    body: form,
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`brand-files failed (${res.status}): ${text}`)
  }
  return JSON.parse(text)
}

export function generateOneTimePassword(length = 14) {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const eq = token.indexOf('=')
    if (eq > 0) {
      args[token.slice(2, eq)] = token.slice(eq + 1)
    } else {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) {
        args[token.slice(2)] = 'true'
      } else {
        args[token.slice(2)] = next
        i++
      }
    }
  }
  return args
}
