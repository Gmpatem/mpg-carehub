import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain script without types
import { prepareLocalFunctionsWorkspace } from '../../scripts/lib/local-functions-workspace.mjs'

describe('local functions runtime workspace', () => {
  it('mirrors only source/config on Windows, preserving the original and excluding secrets/database files', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'carehub-functions-test-'))
    mkdirSync(path.join(root, 'supabase', 'functions', 'example'), {
      recursive: true,
    })
    writeFileSync(
      path.join(root, 'supabase', 'config.jsonc'),
      '{"project_id":"test"}',
    )
    writeFileSync(
      path.join(root, 'supabase', 'functions', 'example', 'index.ts'),
      'export const test = true',
    )
    writeFileSync(path.join(root, '.env.local'), 'test-secret-not-for-copying')
    const target = prepareLocalFunctionsWorkspace(root, 'win32')
    expect(target).not.toBe(root)
    expect(
      readFileSync(
        path.join(target, 'supabase', 'functions', 'example', 'index.ts'),
        'utf8',
      ),
    ).toBe('export const test = true')
    expect(existsSync(path.join(target, '.env.local'))).toBe(false)
    expect(existsSync(path.join(target, 'supabase', 'migrations'))).toBe(false)
    expect(existsSync(path.join(root, 'supabase', 'config.jsonc'))).toBe(true)
  })
  it('keeps native non-Windows workflows unchanged', () => {
    expect(prepareLocalFunctionsWorkspace('/sample', 'linux')).toBe('/sample')
  })
})
