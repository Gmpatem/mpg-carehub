import {
  createScriptAdminClient,
  parseCliArgs,
  requireScriptConfig,
} from './lib/supabase-script.mjs'

async function main() {
  const args = parseCliArgs()
  const config = requireScriptConfig({ requireAppAndDomain: false })
  const code = args.code ? args.code.trim().toLowerCase() : null
  const all = args.all === 'true'

  if (!code && !all) {
    console.error(
      'Usage: node scripts/mark-restored.mjs --code <code>  OR  node scripts/mark-restored.mjs --all',
    )
    process.exit(1)
  }

  const adminClient = createScriptAdminClient(config)
  const { data, error } = await adminClient.rpc('mpg_mark_database_restored', {
    p_clinic_code: code,
  })
  if (error) throw error

  console.log('Marked restored with new data_version:')
  for (const row of data ?? []) {
    console.log(`  ${row.code}: data_version=${row.data_version}`)
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
