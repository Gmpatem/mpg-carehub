/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/cn'

const theme = readFileSync('src/styles/theme.css', 'utf8')
const names = (kind: string) =>
  Array.from(theme.matchAll(new RegExp(`--${kind}-([a-z0-9-]+?):`, 'g')))
    .map((m) => m[1]!)
    .filter((name) => !name.includes('--'))

describe('cn', () => {
  it.each(names('text'))('keeps the size text-%s beside a colour', (name) => {
    expect(cn(`text-${name}`, 'text-ink')).toBe(`text-${name} text-ink`)
    expect(cn('text-4xl', `text-${name}`)).toBe(`text-${name}`)
  })

  it.each(names('radius'))('knows the corner rounded-%s', (name) => {
    expect(cn('rounded-none', `rounded-${name}`)).toBe(`rounded-${name}`)
  })

  it.each(names('spacing'))('knows the measure %s', (name) => {
    expect(cn('h-1', `h-${name}`)).toBe(`h-${name}`)
  })
})
