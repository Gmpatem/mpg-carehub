import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import readline from 'node:readline'
import {
  createScriptAdminClient,
  createScriptPublishableClient,
  generateBrandIconsWithChromium,
  generateOneTimePassword,
  publishBrandFilesAsAdmin,
  requireScriptConfig,
} from './lib/supabase-script.mjs'
import { askFunction, startEdgeFunctions } from './lib/edge-functions.mjs'
import {
  SAMPLE_STAFF_SPECS,
  seedFilledSampleHospital,
} from './lib/seed-sample-hospital.mjs'

const PREVIEW_PORT = 4173
const HOSPITAL_CODE = 'palm-valley'
const HOSPITAL_NAME = 'Palm Valley Hospital'
const HOSPITAL_SHORT_NAME = 'Palm Valley Hospital'
const HOSPITAL_COLOUR = 'teal'

function runCommand(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    stdio: 'pipe',
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...options,
  })
}

function runCommandInherit(cmd, args, options = {}) {
  execFileSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  })
}

function formatScriptError(err) {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object') {
    const parts = []
    if ('code' in err && err.code) parts.push(`[${String(err.code)}]`)
    if ('message' in err && err.message) parts.push(String(err.message))
    if ('details' in err && err.details)
      parts.push(`details: ${String(err.details)}`)
    if ('hint' in err && err.hint) parts.push(`hint: ${String(err.hint)}`)
    if (parts.length > 0) return parts.join(' — ')
    try {
      return JSON.stringify(err)
    } catch {
      return String(err)
    }
  }
  return String(err)
}

function failOneSentence(message) {
  console.error(message)
  process.exit(1)
}

async function canBindHostPort(port, host) {
  return await new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.on('error', (err) => {
      if (err && typeof err === 'object' && 'code' in err) {
        if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL') {
          resolve(true)
          return
        }
      }
      resolve(false)
    })
    server.listen({ port, host }, () => {
      server.close(() => resolve(true))
    })
  })
}

async function isPortFree(port) {
  const [v4Free, v6Free] = await Promise.all([
    canBindHostPort(port, '127.0.0.1'),
    canBindHostPort(port, '::1'),
  ])
  return v4Free && v6Free
}

function checkTools() {
  try {
    runCommand('docker', ['--version'])
  } catch {
    failOneSentence(
      'Docker is not installed; install Docker Desktop, start it, and run pnpm try again.',
    )
  }

  try {
    runCommand('docker', ['info'])
  } catch {
    failOneSentence(
      'Docker Desktop is not running; open Docker Desktop, wait until it is ready, and run pnpm try again.',
    )
  }

  const nodeMajor = Number(process.versions.node.split('.')[0])
  if (nodeMajor !== 24 && nodeMajor !== 26) {
    failOneSentence(
      `Node.js 24 or 26 is required (found ${process.versions.node}); switch with "fnm use 24" and run pnpm try again.`,
    )
  }
}

function findKongContainer() {
  try {
    const out = runCommand('docker', ['ps', '-a', '--format', '{{.Names}}'])
    const names = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    return names.find((name) => /^supabase_kong_/i.test(name)) ?? null
  } catch {
    return null
  }
}

function isContainerRunning(name) {
  try {
    const out = runCommand('docker', [
      'inspect',
      '-f',
      '{{.State.Running}}',
      name,
    ])
    return out.trim() === 'true'
  } catch {
    return false
  }
}

function findEdgeRuntimeContainer() {
  try {
    const out = runCommand('docker', ['ps', '-a', '--format', '{{.Names}}'])
    const names = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    return names.find((name) => /^supabase_edge_runtime_/i.test(name)) ?? null
  } catch {
    return null
  }
}

// The container holds no data, only the running functions. Stopped ones count
// too. Returns whether there was one.
function removeEdgeRuntimeContainer() {
  const name = findEdgeRuntimeContainer()
  if (!name) return false
  try {
    runCommand('docker', ['rm', '-f', name])
  } catch {
    // Already being removed
  }
  return true
}

const FUNCTIONS_FAILURE = {
  ended: 'Local Edge Functions stopped by themselves while starting.',
  broken: 'Local Edge Functions started, but the functions cannot load.',
  slow: 'Local Edge Functions did not answer in time.',
}

function writeTryEnvFile() {
  const rootDir = process.cwd()
  const scriptsEnvPath = path.join(rootDir, '.env.scripts.local')
  const tryEnvPath = path.join(rootDir, '.env.try.local')
  const base = existsSync(scriptsEnvPath)
    ? readFileSync(scriptsEnvPath, 'utf8')
    : ''
  const filtered = base
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('MOBILE_MONEY_TEST='))
    .join('\n')
    .trimEnd()
  writeFileSync(tryEnvPath, `${filtered}\nMOBILE_MONEY_TEST=on\n`, 'utf8')
  return tryEnvPath
}

function getSupabaseEnvMap() {
  const out = runCommand('pnpm', ['exec', 'supabase', 'status', '-o', 'env'])
  const map = new Map()
  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim()
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if (val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1)
    }
    map.set(key, val)
  }
  return map
}

function ensureLocalEnvFiles() {
  const rootDir = process.cwd()
  const envLocalPath = path.join(rootDir, '.env.local')
  const envScriptsPath = path.join(rootDir, '.env.scripts.local')
  const needsLocal = !existsSync(envLocalPath)
  const needsScripts = !existsSync(envScriptsPath)
  if (!needsLocal && !needsScripts) return

  const supa = getSupabaseEnvMap()
  const apiUrl = supa.get('API_URL') || 'http://127.0.0.1:54321'
  const pubKey = supa.get('PUBLISHABLE_KEY') || ''
  const secKey = supa.get('SECRET_KEY') || ''
  const appUrl = `http://localhost:${PREVIEW_PORT}`
  const staffDomain = 'staff.mpgcarehub.local'

  if (needsLocal) {
    writeFileSync(
      envLocalPath,
      [
        `VITE_SUPABASE_URL=${apiUrl}`,
        `VITE_SUPABASE_PUBLISHABLE_KEY=${pubKey}`,
        `VITE_APP_URL=${appUrl}`,
        `VITE_STAFF_EMAIL_DOMAIN=${staffDomain}`,
        '',
      ].join('\n'),
      'utf8',
    )
  }
  if (needsScripts) {
    writeFileSync(
      envScriptsPath,
      [
        `SUPABASE_URL=${apiUrl}`,
        `SUPABASE_SECRET_KEY=${secKey}`,
        `VITE_SUPABASE_PUBLISHABLE_KEY=${pubKey}`,
        `APP_URL=${appUrl}`,
        `STAFF_EMAIL_DOMAIN=${staffDomain}`,
        '',
      ].join('\n'),
      'utf8',
    )
  }
}

async function isHttpReachable(url, method = 'GET') {
  try {
    const res = await fetch(url, { method })
    return res.status > 0
  } catch {
    return false
  }
}

async function waitForHttp(url, timeoutMs, method = 'GET') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isHttpReachable(url, method)) return true
    await new Promise((r) => setTimeout(r, 400))
  }
  return false
}

async function removeSampleHospitalIfNew(adminClient, code) {
  const { data: existing, error } = await adminClient
    .from('clinics')
    .select('id, is_sample, staff(user_id)')
    .eq('code', code)
    .maybeSingle()

  if (error) throw error
  if (!existing) return { existed: false }

  if (!existing.is_sample) {
    failOneSentence(
      `The hospital "${code}" is not a sample hospital, so pnpm try will never remove or overwrite it.`,
    )
  }

  const userIds = Array.isArray(existing.staff)
    ? existing.staff.map((s) => s.user_id).filter(Boolean)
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

  return { existed: true }
}

async function ensureSampleHospital(config, recreateNew) {
  const adminClient = createScriptAdminClient(config)

  if (recreateNew) {
    await removeSampleHospitalIfNew(adminClient, HOSPITAL_CODE)
  } else {
    const { data: existing, error } = await adminClient
      .from('clinics')
      .select('id, is_sample')
      .eq('code', HOSPITAL_CODE)
      .maybeSingle()
    if (error) throw error
    if (existing) {
      if (!existing.is_sample) {
        failOneSentence(
          `The hospital "${HOSPITAL_CODE}" is not a sample hospital and cannot be used by pnpm try.`,
        )
      }
      return { created: false, credentials: [] }
    }
  }

  const clinicId = randomUUID()
  const { error: clinicErr } = await adminClient.from('clinics').insert({
    id: clinicId,
    code: HOSPITAL_CODE,
    name: HOSPITAL_NAME,
    short_name: HOSPITAL_SHORT_NAME,
    is_sample: true,
    main_colour: HOSPITAL_COLOUR,
    phone: '+237 600 000 100',
    address: 'Sample Avenue, Douala',
    receipt_footer: 'Test data - do not use for real patients',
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
    data_version: 1,
    last_seq: 1,
    seq: 1,
  })
  if (clinicErr) throw clinicErr

  const staffSpecs = SAMPLE_STAFF_SPECS

  const credentials = []
  const credentialsByUsername = {}
  let adminEmail = ''
  let adminPassword = ''

  for (const spec of staffSpecs) {
    const password = generateOneTimePassword()
    const email = `${spec.username}.${HOSPITAL_CODE}@${config.staffEmailDomain}`
    const { data: authData, error: authErr } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { clinic_id: clinicId, username: spec.username },
      })
    if (authErr || !authData?.user) {
      throw new Error(`Failed creating ${spec.username}: ${authErr?.message}`)
    }
    const { error: staffErr } = await adminClient.from('staff').insert({
      id: randomUUID(),
      clinic_id: clinicId,
      user_id: authData.user.id,
      full_name: spec.full_name,
      username: spec.username,
      roles: spec.roles,
      active: true,
      must_change_password: true,
      seq: 1,
    })
    if (staffErr) throw staffErr
    credentials.push({
      username: spec.username,
      roles: spec.roles.join(', '),
      password,
    })
    credentialsByUsername[spec.username] = password
    if (spec.username === 'admin') {
      adminEmail = email
      adminPassword = password
    }
  }

  const pubClient = createScriptPublishableClient(config)
  const { data: signInData, error: signInErr } =
    await pubClient.auth.signInWithPassword({
      email: adminEmail,
      password: adminPassword,
    })
  if (signInErr || !signInData.session) {
    throw new Error(`Failed signing in sample admin: ${signInErr?.message}`)
  }

  const icons = await generateBrandIconsWithChromium({
    name: HOSPITAL_NAME,
    shortName: HOSPITAL_SHORT_NAME,
    colour: HOSPITAL_COLOUR,
  })
  await publishBrandFilesAsAdmin({
    supabaseUrl: config.supabaseUrl,
    adminAccessToken: signInData.session.access_token,
    hospitalCode: HOSPITAL_CODE,
    icons,
  })

  const seedInfo = await seedFilledSampleHospital({
    adminClient,
    createPublishableClient: () => createScriptPublishableClient(config),
    config,
    hospitalCode: HOSPITAL_CODE,
    clinicId,
    credentialsByUsername,
  })

  return { created: true, credentials, barcodes: seedInfo.barcodes ?? [] }
}

async function sampleHospitalExists(config) {
  const { data, error } = await createScriptAdminClient(config)
    .from('clinics')
    .select('id')
    .eq('code', HOSPITAL_CODE)
    .eq('is_sample', true)
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

function killProcessTree(proc) {
  if (!proc || proc.killed || proc.exitCode !== null) return
  if (process.platform === 'win32' && proc.pid) {
    try {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], {
        stdio: 'ignore',
      })
      return
    } catch {
      // Fallback below
    }
  }
  try {
    proc.kill('SIGTERM')
  } catch {
    // Ignore
  }
}

async function main() {
  const args = process.argv.slice(2)
  const recreateNew = args.includes('--new')

  checkTools()

  const free4173 = await isPortFree(PREVIEW_PORT)
  if (!free4173) {
    failOneSentence(
      `Port ${PREVIEW_PORT} is already in use; stop the other preview or server using that port and run pnpm try again.`,
    )
  }

  let startedSupabase = false
  let supabaseUp = false
  try {
    runCommand('pnpm', ['exec', 'supabase', 'status'])
    supabaseUp = true
  } catch {
    supabaseUp = false
  }

  if (!supabaseUp) {
    console.log('Starting local Supabase...')
    try {
      runCommandInherit(
        'pnpm',
        [
          'exec',
          'supabase',
          'start',
          '-x',
          'imgproxy,logflare,vector,supavisor',
        ],
        {
          env: {
            ...process.env,
            APP_URL: `http://localhost:${PREVIEW_PORT}`,
            PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
            STAFF_EMAIL_DOMAIN: 'staff.mpgcarehub.local',
          },
        },
      )
      startedSupabase = true
    } catch {
      failOneSentence(
        'Could not start local Supabase; check Docker Desktop and free ports, then run pnpm try again.',
      )
    }
  } else {
    const kong = findKongContainer()
    if (kong && !isContainerRunning(kong)) {
      console.log(`Starting stopped Supabase gateway (${kong})...`)
      runCommand('docker', ['start', kong])
    }
  }

  console.log('Applying any new database migrations...')
  try {
    runCommandInherit('pnpm', ['exec', 'supabase', 'migration', 'up'])
  } catch {
    failOneSentence(
      'Database migrations failed; inspect supabase/migrations or run "pnpm supabase:reset" if this is a fresh test database.',
    )
  }

  ensureLocalEnvFiles()
  const config = requireScriptConfig({ requireAppAndDomain: true })

  // Always write .env.try.local with MOBILE_MONEY_TEST=on (only for pnpm try),
  // and replace any Edge Functions container that is already there, so new
  // functions and env vars are guaranteed live.
  writeTryEnvFile()
  console.log('Starting local Edge Functions with test payments on...')
  const functionsUrl = `${config.supabaseUrl}/functions/v1/brand-files`
  const functionsResult = await startEdgeFunctions({
    spawnServe: () =>
      spawn(
        'pnpm',
        [
          'exec',
          'supabase',
          'functions',
          'serve',
          '--env-file',
          '.env.try.local',
        ],
        { stdio: 'pipe', shell: process.platform === 'win32' },
      ),
    ask: () => askFunction(functionsUrl),
    stop: killProcessTree,
    removeContainer: removeEdgeRuntimeContainer,
    onWaiting: (seconds) =>
      console.log(`Still starting Edge Functions (${seconds} seconds)...`),
    onRetry: (failure) =>
      console.log(`${FUNCTIONS_FAILURE[failure]} Trying again...`),
  })
  const functionsProc = functionsResult.ok ? functionsResult.proc : null
  const startedFunctions = functionsResult.ok

  let keptHospital = false
  if (!functionsResult.ok) {
    console.error('')
    console.error(FUNCTIONS_FAILURE[functionsResult.failure])
    console.error('Last lines from the Edge Functions:')
    for (const line of functionsResult.logLines) console.error(`  ${line}`)
    console.error('')
    // Only making a hospital needs the functions. One that is already there
    // opens without them, so the app can still be tried.
    if (!(await sampleHospitalExists(config))) {
      if (startedSupabase) {
        try {
          runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
        } catch {
          // Ignore
        }
      }
      failOneSentence(
        'The sample hospital cannot be made without the Edge Functions; send the lines above to get this corrected.',
      )
    }
    keptHospital = recreateNew
  }

  let hospitalResult
  try {
    hospitalResult = await ensureSampleHospital(
      config,
      recreateNew && functionsResult.ok,
    )
  } catch (err) {
    if (startedFunctions) killProcessTree(functionsProc)
    if (startedSupabase) {
      try {
        runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
      } catch {
        // Ignore
      }
    }
    throw err
  }

  console.log('Building MPG Care Hub...')
  try {
    runCommandInherit('pnpm', ['build'])
  } catch {
    if (startedFunctions) killProcessTree(functionsProc)
    if (startedSupabase) {
      try {
        runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
      } catch {
        // Ignore
      }
    }
    failOneSentence(
      'Building the web app failed; run "pnpm check" to inspect compiler errors.',
    )
  }

  const viteBin = path.join(
    process.cwd(),
    'node_modules',
    'vite',
    'bin',
    'vite.js',
  )
  if (!existsSync(viteBin)) {
    if (startedFunctions) killProcessTree(functionsProc)
    if (startedSupabase) {
      try {
        runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
      } catch {
        // Ignore
      }
    }
    failOneSentence(
      'Vite binary is missing; run "pnpm install" and then run pnpm try again.',
    )
  }

  const previewProc = spawn(
    process.execPath,
    [
      viteBin,
      'preview',
      '--host',
      'localhost',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    {
      stdio: 'pipe',
    },
  )
  let previewErr = ''
  previewProc.stderr?.on('data', (chunk) => {
    previewErr += chunk.toString()
  })

  const appAddress = `http://localhost:${PREVIEW_PORT}/h/${HOSPITAL_CODE}/`
  const previewReady = await waitForHttp(
    `http://localhost:${PREVIEW_PORT}/`,
    15_000,
  )
  if (!previewReady) {
    if (previewErr.trim()) {
      console.error(previewErr.trim())
    }
    killProcessTree(previewProc)
    if (startedFunctions) killProcessTree(functionsProc)
    if (startedSupabase) {
      try {
        runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
      } catch {
        // Ignore
      }
    }
    failOneSentence(
      `The app server did not open on port ${PREVIEW_PORT}; check for port conflicts and try again.`,
    )
  }

  console.log('')
  console.log('==============================================================')
  console.log(`MPG Care Hub ready at: ${appAddress}`)
  if (hospitalResult.created) {
    console.log('')
    console.log('One-time passwords for Palm Valley Hospital (printed once):')
    for (const c of hospitalResult.credentials) {
      console.log(`  - ${c.username} (${c.roles}): ${c.password}`)
    }
    if (hospitalResult.barcodes && hospitalResult.barcodes.length > 0) {
      console.log('')
      console.log('Sample barcodes to try scanning:')
      for (const bc of hospitalResult.barcodes) {
        console.log(`  - ${bc.code}  ${bc.name}`)
      }
    }
  } else {
    console.log(
      'Sample hospital Palm Valley Hospital is already there (use "pnpm try --new" to reset it).',
    )
  }
  if (keptHospital) {
    console.log(
      'It was NOT made new this time: your data and passwords are the same as before.',
    )
  }
  if (!startedFunctions) {
    console.log(
      'Without Edge Functions these do not work: a first login (choosing a new password), adding staff, changing the logo, and mobile money requests.',
    )
  }
  console.log('')
  console.log('Commands while running:')
  console.log(
    '  off + Enter   -> stop only the local Supabase gateway (simulate offline)',
  )
  console.log('  on  + Enter   -> start the local Supabase gateway again')
  console.log('  quit + Enter  -> stop what pnpm try started and exit')
  console.log('==============================================================')
  console.log('')

  let shuttingDown = false
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  })

  const cleanup = () => {
    if (shuttingDown) return
    shuttingDown = true
    console.log('\nStopping...')
    try {
      rl.close()
    } catch {
      // Ignore
    }

    const kong = findKongContainer()
    if (kong && !isContainerRunning(kong)) {
      try {
        runCommand('docker', ['start', kong])
      } catch {
        // Ignore
      }
    }

    killProcessTree(previewProc)
    if (startedFunctions) {
      killProcessTree(functionsProc)
      removeEdgeRuntimeContainer()
    }
    if (startedSupabase) {
      try {
        runCommandInherit('pnpm', ['exec', 'supabase', 'stop'])
      } catch {
        // Ignore
      }
    }
    process.exit(0)
  }

  process.on('SIGINT', cleanup)
  process.on('SIGTERM', cleanup)

  previewProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`App preview exited unexpectedly (${code ?? 0}).`)
      cleanup()
    }
  })

  rl.on('line', (rawLine) => {
    const cmd = rawLine.trim().toLowerCase()
    if (!cmd) return
    if (cmd === 'off') {
      const kong = findKongContainer()
      if (!kong) {
        console.log('Could not find the local Supabase gateway container.')
        return
      }
      try {
        runCommand('docker', ['stop', kong])
        console.log('Gateway stopped. The server connection is now off.')
      } catch (err) {
        console.error(
          `Could not stop the local Supabase gateway: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      return
    }

    if (cmd === 'on') {
      const kong = findKongContainer()
      if (!kong) {
        console.log('Could not find the local Supabase gateway container.')
        return
      }
      try {
        runCommand('docker', ['start', kong])
        console.log('Gateway started. The server connection is back on.')
      } catch (err) {
        console.error(
          `Could not start the local Supabase gateway: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      return
    }

    if (cmd === 'quit' || cmd === 'exit') {
      cleanup()
    }
  })

  rl.on('close', () => {
    if (!shuttingDown) {
      cleanup()
    }
  })
}

main().catch((err) => {
  console.error(formatScriptError(err))
  process.exit(1)
})
