// Makes the filled Palm Valley hospital new on the ONLINE demo project.
// It only ever removes a hospital marked as a sample. Logins stay the same,
// because the passwords are kept in .online-logins.local (never in Git).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { HOSPITAL_CODE, ensurePalmValley } from './lib/palm-valley.mjs'
import { requireScriptConfig } from './lib/supabase-script.mjs'

const LOGINS_FILE = '.online-logins.local'

async function main() {
  const config = requireScriptConfig({ requireAppAndDomain: true })
  const passwords = existsSync(LOGINS_FILE)
    ? JSON.parse(readFileSync(LOGINS_FILE, 'utf8'))
    : {}

  const started = Date.now()
  const result = await ensurePalmValley(config, true, { passwords })
  const saved = Object.fromEntries(
    result.credentials.map((c) => [c.username, c.password]),
  )
  writeFileSync(LOGINS_FILE, JSON.stringify(saved, null, 2), { mode: 0o600 })

  console.log(`Ready: ${config.appUrl}/h/${HOSPITAL_CODE}/`)
  console.log(`Logins are in ${LOGINS_FILE}`)
  console.log(`Took ${Math.round((Date.now() - started) / 1000)} seconds`)
}

main().catch((err) => {
  console.error(err?.message ?? err)
  process.exit(1)
})
