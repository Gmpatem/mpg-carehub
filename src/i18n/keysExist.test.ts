import { describe, expect, it } from 'vitest'

type Words = { [key: string]: string | Words }

const sources = import.meta.glob<string>(
  ['../**/*.ts', '../**/*.tsx', '!../**/*.test.*'],
  { query: '?raw', import: 'default', eager: true },
)
const english = import.meta.glob<Words>('./en/*.json', {
  import: 'default',
  eager: true,
})
const words = new Map(
  Object.entries(english).map(([path, data]) => [
    path.replace('./en/', '').replace('.json', ''),
    data,
  ]),
)

function exists(namespace: string, key: string): boolean {
  let here: string | Words | undefined = words.get(namespace)
  const parts = key.split('.')
  for (const [at, part] of parts.entries()) {
    if (typeof here !== 'object') return false
    if (at === parts.length - 1 && `${part}_other` in here) return true
    here = here[part]
  }
  return here !== undefined
}

describe('words on the screen', () => {
  it('every text the code asks for by name exists', () => {
    const missing: string[] = []
    for (const [path, source] of Object.entries(sources)) {
      for (const [, namespace, key] of source.matchAll(
        /['"]([a-z][A-Za-z]*):([A-Za-z0-9_.]+)['"]/g,
      )) {
        if (words.has(namespace!) && !exists(namespace!, key!)) {
          missing.push(`${path}: ${namespace}:${key}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
