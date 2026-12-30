import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Docker Desktop cannot reliably copy the runtime from some secondary drives. */
export function prepareLocalFunctionsWorkspace(
  rootDir,
  platform = process.platform,
  tempDir = os.tmpdir(),
) {
  if (platform !== 'win32') return rootDir
  const workspace = mkdtempSync(path.join(tempDir, 'carehub-functions-'))
  const target = path.join(workspace, 'supabase')
  mkdirSync(target)
  for (const name of ['config.jsonc', 'config.toml']) {
    const source = path.join(rootDir, 'supabase', name)
    if (existsSync(source)) copyFileSync(source, path.join(target, name))
  }
  cpSync(
    path.join(rootDir, 'supabase', 'functions'),
    path.join(target, 'functions'),
    { recursive: true },
  )
  return workspace
}
