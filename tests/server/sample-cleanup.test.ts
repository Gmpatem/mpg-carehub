import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import {
  createE2eHospital,
  deleteE2eHospital,
  getE2eSupabaseConfig,
  makeE2eAdminClient,
} from '../e2e/helpers/supabaseE2e.js'

const exec = promisify(execFile)

async function localContainer() {
  const config = getE2eSupabaseConfig()
  const api = new URL(config.supabaseUrl)
  if (!['localhost', '127.0.0.1'].includes(api.hostname))
    throw new Error('Local database required')
  const text = readFileSync('.env.scripts.local', 'utf8')
  const db = new URL(
    process.env.DB_URL ?? text.match(/^DB_URL=(.+)$/m)![1]!.trim(),
  )
  if (!['localhost', '127.0.0.1'].includes(db.hostname))
    throw new Error('Local database required')
  const { stdout } = await exec('docker', [
    'ps',
    '--filter',
    `publish=${db.port}`,
    '--format',
    '{{.Names}}',
  ])
  const containers = stdout.trim().split(/\r?\n/)
  if (containers.length !== 1 || !containers[0]!.startsWith('supabase_db_'))
    throw new Error('Ambiguous local test database')
  return containers[0]!
}

function session(container: string) {
  const process = spawn('docker', [
    'exec',
    '-i',
    container,
    'psql',
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-At',
  ])
  let stdout = '',
    stderr = ''
  process.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
  })
  process.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  const done = new Promise<string>((resolve, reject) => {
    process.on('error', reject)
    process.on('close', (code) =>
      code === 0
        ? resolve(stdout)
        : reject(new Error(`psql failed (${code}): ${stderr}`)),
    )
  })
  // Attach rejection handling immediately; the caller still awaits the result.
  void done.catch(() => {})
  return { process, done, output: () => stdout }
}

async function waitUntil(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 10_000
  while (!(await check())) {
    if (Date.now() >= deadline)
      throw new Error('Timed out coordinating local transactions')
    await delay(25)
  }
}

it.each([1, 2, 3])(
  'serializes sample cleanup with a concurrent dispense (%i)',
  async () => {
    const container = await localContainer()
    const hospital = await createE2eHospital({
      code: `purge-race-${randomUUID().slice(0, 8)}`,
      name: 'Synthetic Cleanup Race',
      shortName: 'Cleanup',
      staffSpecs: [
        {
          username: 'tester',
          full_name: 'Test Staff',
          roles: ['cashier', 'pharmacist'],
          must_change_password: false,
        },
      ],
    })
    const admin = makeE2eAdminClient()
    const product = randomUUID(),
      batch = randomUUID(),
      patient = randomUUID(),
      visit = randomUUID(),
      item = randomUUID(),
      dispense = randomUUID()
    const common = {
      clinic_id: hospital.clinicId,
      created_by: hospital.staff[0]!.staffId,
      seq: 1,
    }
    const must = (result: { error: unknown }) => {
      if (result.error) throw result.error
    }
    let writer: ReturnType<typeof session> | undefined,
      purger: ReturnType<typeof session> | undefined
    try {
      must(
        await admin.from('products').insert({
          ...common,
          id: product,
          name: 'Synthetic Capsules',
          category: 'drug',
          smallest_unit_name: 'capsule',
          low_stock_level: 0,
          active: true,
        }),
      )
      must(
        await admin.from('batches').insert({
          ...common,
          id: batch,
          product_id: product,
          batch_number: 'TEST',
          expiry_date: '2030-12-31',
        }),
      )
      must(
        await admin.from('patients').insert({
          ...common,
          id: patient,
          patient_number: 'P-1',
          full_name: 'Synthetic Patient',
          sex: 'unknown',
        }),
      )
      must(
        await admin.from('visits').insert({
          ...common,
          id: visit,
          patient_id: patient,
          visit_number: 'V-1',
          opened_at: new Date().toISOString(),
          is_walk_in: false,
          is_emergency: false,
        }),
      )
      must(
        await admin.from('bill_items').insert({
          ...common,
          id: item,
          visit_id: visit,
          kind: 'product',
          product_id: product,
          name: 'Synthetic Capsules',
          unit_name: 'capsule',
          unit_size: 1,
          quantity: 2,
          unit_price: 100,
          amount: 200,
        }),
      )
      must(
        await admin.from('dispenses').insert({
          ...common,
          id: dispense,
          visit_id: visit,
          bill_item_id: item,
          kind: 'dispense',
          quantity: 1,
          given_at: new Date().toISOString(),
        }),
      )
      must(
        await admin.from('stock_movements').insert({
          ...common,
          id: randomUUID(),
          product_id: product,
          batch_id: batch,
          location: 'pharmacy',
          quantity: -1,
          kind: 'dispense',
          dispense_id: dispense,
        }),
      )

      writer = session(container)
      writer.process.stdin.write(
        `begin; select id from public.clinics where id='${hospital.clinicId}' for update; select id from public.dispenses where id='${dispense}' for update;\n\\echo writer_ready\n`,
      )
      await waitUntil(() => writer!.output().includes('writer_ready'))
      const name = `purge-${randomUUID()}`
      purger = session(container)
      purger.process.stdin.end(
        `set application_name='${name}'; select public.mpg_remove_sample_clinic('${hospital.code}');\n`,
      )
      await waitUntil(async () => {
        const { stdout } = await exec('docker', [
          'exec',
          container,
          'psql',
          '-X',
          '-U',
          'postgres',
          '-d',
          'postgres',
          '-Atc',
          `select count(*) from pg_stat_activity where application_name='${name}' and wait_event='transactionid'`,
        ])
        return stdout.trim() === '1'
      })
      // This is a real writer holding the same clinic lock used by push_ops.
      // Without serialization, purge already deleted movements and is blocked on
      // the dispense; the new movement then triggers 23503 when purge resumes.
      writer.process.stdin.end(
        `insert into public.stock_movements(id,clinic_id,product_id,batch_id,location,quantity,kind,dispense_id,created_by,seq) values('${randomUUID()}','${hospital.clinicId}','${product}','${batch}','pharmacy',-1,'dispense','${dispense}','${common.created_by}',2); commit;\n`,
      )
      await writer.done
      await purger.done
      const remaining = await admin
        .from('clinics')
        .select('id')
        .eq('id', hospital.clinicId)
      must(remaining)
      expect(remaining.data).toEqual([])
    } finally {
      for (const child of [writer?.process, purger?.process] as Array<
        ChildProcessWithoutNullStreams | undefined
      >) {
        if (child && child.exitCode === null) {
          child.stdin.end('rollback;\n')
          child.kill()
        }
      }
      await deleteE2eHospital(hospital.code)
    }
  },
  30_000,
)
