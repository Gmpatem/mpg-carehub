// Checks that the code follows docs/DESIGN.md. Run: node scripts/check-design.mjs
// Uses only Node. Do not weaken a rule to make it pass.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'

const root = process.argv[2] ?? process.cwd()
const problems = []
const read = (path) => readFileSync(join(root, path), 'utf8')

function filesIn(dir) {
  const full = join(root, dir)
  if (!existsSync(full)) return []
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const path = join(full, entry.name)
    if (entry.isDirectory()) return filesIn(relative(root, path))
    return [relative(root, path).split(sep).join('/')]
  })
}

// Blank out comments but keep line numbers.
const withoutComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:"'`])\/\/.*$/gm, '$1')

function report(path, text, index, message) {
  problems.push(
    `${path}:${text.slice(0, index).split('\n').length}  ${message}`,
  )
}

function find(path, text, pattern, message) {
  for (const match of text.matchAll(pattern)) {
    report(path, text, match.index, message(match[1] ?? match[0]))
  }
}

// Which folders each folder may not import from.
const FORBIDDEN = {
  features: ['app'],
  components: ['app', 'features', 'db', 'sync'],
  db: ['app', 'features', 'components', 'sync'],
  sync: ['app', 'features', 'components'],
  rules: ['app', 'features', 'components', 'db', 'sync'],
  lib: ['app', 'features', 'components', 'db', 'sync', 'rules'],
  config: ['app', 'features', 'components', 'db', 'sync', 'rules'],
}
const place = (path) => {
  const [, home, area] = path.split('/')
  return { home, area }
}

const TOKENS = 'src/styles/tokens.css'
const BRAND = 'src/config/brand.ts'
const code = filesIn('src').filter(
  (p) => /\.(tsx?|css)$/.test(p) && !/\.(test|spec)\.tsx?$/.test(p),
)

for (const path of code) {
  const text = withoutComments(read(path))
  const inFeature = path.startsWith('src/features/')
  const inShared = path.startsWith('src/components/')

  // 1. Values live in tokens.css only.
  if (path !== TOKENS && path !== BRAND) {
    find(
      path,
      text,
      /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|oklch)\(/gi,
      (m) => `colour value "${m}" belongs in ${TOKENS}`,
    )
  }
  if (!/\.tsx?$/.test(path)) continue
  find(
    path,
    text,
    /[\w-]+-\[(?:#|\d|rgb|hsl)[^\]]*\]/g,
    (m) => `one-off value "${m}": use a token class`,
  )

  // 2. Screens are built from shared parts and set no look of their own.
  if (inFeature) {
    find(
      path,
      text,
      /<(button|input|select|textarea|table|dialog)\b/g,
      (m) => `raw <${m}>: use the shared component from src/components`,
    )
    find(
      path,
      text,
      /\bstyle=\{/g,
      () => 'style={…} is not allowed on a screen',
    )
    find(
      path,
      text,
      /from\s+["']((?:@radix-ui|radix-ui|@base-ui|lucide-react)[^"']*)["']/g,
      (m) => `"${m}" may only be imported in src/components`,
    )
    for (const attr of text.matchAll(
      /\bclassName=(?:"([^"]*)"|\{([^}]*)\})/g,
    )) {
      const look = (attr[1] ?? attr[2]).match(
        /(?<![\w-])(?:(?:bg|text|font|border|rounded|shadow|ring|outline|leading|tracking|animate|transition|duration|fill|stroke|divide|opacity)-[\w./-]+|border|rounded|shadow|italic|uppercase|underline)(?![\w-])/g,
      )
      if (look)
        report(
          path,
          text,
          attr.index,
          `look class "${look.join(' ')}" belongs in a shared component`,
        )
    }
  }

  // 3. Imports go one way: app > features > components, db, sync, rules > lib, config.
  const from = place(path)
  for (const match of text.matchAll(
    /(?:from|import)\s*\(?\s*["']([^"']+)["']/g,
  )) {
    const spec = match[1]
    if (from.home === 'rules' && /^(react|react-dom|dexie)/.test(spec))
      report(
        path,
        text,
        match.index,
        `src/rules must stay plain functions, but imports "${spec}"`,
      )
    const target = spec.startsWith('@/')
      ? `src/${spec.slice(2)}`
      : spec.startsWith('.')
        ? posix.join(posix.dirname(path), spec)
        : null
    if (!target) continue
    const to = place(target)
    if (FORBIDDEN[from.home]?.includes(to.home))
      report(
        path,
        text,
        match.index,
        `src/${from.home} must not import from src/${to.home} ("${spec}")`,
      )
    if (
      from.home === 'features' &&
      to.home === 'features' &&
      from.area !== to.area
    )
      report(
        path,
        text,
        match.index,
        `the ${from.area} area imports from ${to.area}: move the shared piece to src/components/shared, src/rules or src/lib`,
      )
  }

  // 4. Words live in the language files.
  if (
    path.endsWith('.tsx') &&
    (inFeature || inShared || path.startsWith('src/app/'))
  ) {
    find(
      path,
      text,
      />\s*([^<>{}=;()]*\p{L}{2,}[^<>{}=;()]*?)\s*<\//gu,
      (m) => `text "${m.trim().slice(0, 40)}" belongs in src/i18n`,
    )
    find(
      path,
      text,
      /\b(?:label|title|placeholder|help|alt|aria-label)="([^"]*\p{L}{2,}[^"]*)"/gu,
      (m) => `text "${m.slice(0, 40)}" belongs in src/i18n`,
    )
  }
}

// 5. English and French have the same keys and the same {{values}}.
const flat = (node, prefix = '') =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? flat(value, `${prefix}${key}.`)
      : [[`${prefix}${key}`, String(value)]],
  )
const languages = ['en', 'fr'].map((l) =>
  filesIn(`src/i18n/${l}`).filter((p) => p.endsWith('.json')),
)
if (languages.some((files) => files.length)) {
  const load = (lang) => {
    const words = new Map()
    for (const file of filesIn(`src/i18n/${lang}`).filter((p) =>
      p.endsWith('.json'),
    )) {
      const name = file.slice(`src/i18n/${lang}/`.length)
      for (const [key, value] of flat(JSON.parse(read(file)))) {
        const base = `${name}: ${key.replace(/_(zero|one|two|few|many|other)$/, '')}`
        if (!value.trim()) problems.push(`${file}  "${key}" is empty`)
        words.set(
          base,
          new Set([
            ...(words.get(base) ?? []),
            ...(value.match(/\{\{[^}]+\}\}/g) ?? []),
          ]),
        )
      }
    }
    return words
  }
  const en = load('en')
  const fr = load('fr')
  for (const [key, slots] of en) {
    if (!fr.has(key)) problems.push(`src/i18n/fr/${key}  is missing`)
    else if ([...slots].sort().join() !== [...fr.get(key)].sort().join())
      problems.push(
        `src/i18n/fr/${key}  uses different {{values}} from English`,
      )
  }
  for (const key of fr.keys())
    if (!en.has(key)) problems.push(`src/i18n/en/${key}  is missing`)
}

// 6. Colours stay readable.
if (existsSync(join(root, TOKENS))) {
  const token = {} // the standard values
  const brands = new Map() // the values of each hospital colour
  for (const [, selector, inside] of withoutComments(read(TOKENS)).matchAll(
    /([^{}]+)\{([^{}]*)\}/g,
  )) {
    const values = Object.fromEntries(
      [...inside.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [
        m[1],
        m[2],
      ]),
    )
    if (selector.includes(':root')) Object.assign(token, values)
    for (const [, code] of selector.matchAll(
      /\[data-brand=["']([\w-]+)["']\]/g,
    )) {
      brands.set(code, values)
      const names = [...inside.matchAll(/--([\w-]+)\s*:/g)]
        .map((m) => m[1])
        .sort()
        .join()
      if (names !== 'field-ring,main,main-dark,main-glow,main-soft,side')
        problems.push(
          `${TOKENS}  the "${code}" colour must set exactly main, main-dark, main-soft, main-glow, field-ring and side`,
        )
    }
  }
  if (!brands.has('teal'))
    problems.push(`${TOKENS}  the standard "teal" colour is missing`)
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const pairs = [
    ['ink', 'page', 4.5],
    ['ink', 'surface', 4.5],
    ['ink', 'warn-bg', 4.5],
    ['ink', 'main-glow', 4.5],
    ['bad-ink', 'main-glow', 4.5],
    ['warn-ink', 'main-glow', 4.5],
    ['main', 'main-soft', 3],
    ['main', 'page', 3],
    ['ink-menu', 'surface', 4.5],
    ['ink-quiet', 'page', 4.5],
    ['ink-quiet', 'surface', 4.5],
    ['ink-quiet', 'info-bg', 4.5],
    ['ink-quiet', 'main-soft', 4.5],
    ['on-main', 'main', 4.5],
    ['on-main', 'main-dark', 4.5],
    ['on-main', 'danger', 4.5],
    ['on-main', 'ink', 4.5],
    ['main-dark', 'main-soft', 4.5],
    ['main-dark', 'surface', 4.5],
    ['main', 'surface', 3],
    ['ok-ink', 'ok-bg', 4.5],
    ['ok-area-ink', 'ok-area-bg', 4.5],
    ['ink', 'ok-area-bg', 4.5],
    ['ink-quiet', 'ok-area-bg', 4.5],
    ['warn-ink', 'warn-bg', 4.5],
    ['warn-ink', 'warn-area-bg', 4.5],
    ['ink', 'warn-area-bg', 4.5],
    ['ink-quiet', 'warn-area-bg', 4.5],
    ['debt-ink', 'debt-bg', 4.5],
    ['ink', 'debt-bg', 4.5],
    ['ink-quiet', 'debt-bg', 4.5],
    ['unpaid-ink', 'unpaid-bg', 4.5],
    ['warn-ink', 'surface', 4.5],
    ['bad-ink', 'bad-bg', 4.5],
    ['bad-ink', 'surface', 4.5],
    ['info-ink', 'info-bg', 4.5],
    ['control', 'surface', 3],
    ['control', 'page', 3],
    ['focus', 'surface', 3],
    ['focus', 'page', 3],
    ['danger', 'surface', 3],
    ['on-main', 'side', 4.5],
    ['main-soft', 'side', 4.5],
    ['field-ring', 'side', 4.5],
    ['badge', 'side', 3],
    ['online', 'side', 3],
    ['badge-ink', 'badge', 4.5],
    ['warn-ink', 'main-soft', 4.5],
    ['bad-ink', 'page', 4.5],
    ['warn-ink', 'page', 4.5],
    ['ok-ink', 'page', 4.5],
    ['chart-cash', 'surface', 3],
    ['chart-mtn', 'surface', 3],
    ['chart-orange', 'surface', 3],
    ['chart-office-cash', 'surface', 3],
    ['chart-office-mtn', 'surface', 3],
    ['chart-office-orange', 'surface', 3],
  ]
  const mixWhite = (hex, pct) => {
    const p = pct / 100
    const channels = [1, 3, 5].map((i) => {
      const value = Math.round(
        parseInt(hex.slice(i, i + 2), 16) * p + 255 * (1 - p),
      )
      return value.toString(16).padStart(2, '0')
    })
    return `#${channels.join('')}`
  }
  for (const [code, values] of brands) {
    const all = { ...token, ...values }
    const derived = [
      ['main-area-bg', mixWhite(all.main, 8)],
      ['main-chosen-bg', mixWhite(all.main, 10)],
    ]
    for (const [bgName, bgHex] of derived) {
      for (const [front, least] of [
        ['ink', 4.5],
        ['ink-quiet', 4.5],
        ['main', 3],
      ]) {
        const [hi, lo] = [light(all[front]), light(bgHex)].sort((a, b) => b - a)
        const ratio = (hi + 0.05) / (lo + 0.05)
        if (ratio < least)
          problems.push(
            `${TOKENS}  ${code}: --${front} on --${bgName} (${bgHex}) is ${ratio.toFixed(2)}, needs ${least}`,
          )
      }
    }
    for (const [front, back, least] of pairs) {
      if (code !== 'teal' && !(front in values) && !(back in values)) continue
      if (!all[front] || !all[back]) {
        problems.push(
          `${TOKENS}  "--${all[front] ? back : front}" is missing or is not a six-digit colour`,
        )
        continue
      }
      const [hi, lo] = [light(all[front]), light(all[back])].sort(
        (a, b) => b - a,
      )
      const ratio = (hi + 0.05) / (lo + 0.05)
      if (ratio < least)
        problems.push(
          `${TOKENS}  ${code}: --${front} on --${back} is ${ratio.toFixed(2)}, needs ${least}`,
        )
    }
  }
  // 7. The title-bar colour matches the standard colour, and the list of codes matches the sets.
  if (existsSync(join(root, BRAND))) {
    const theme = read(BRAND).match(
      /themeColor:\s*["'](#[0-9a-f]{6})["']/i,
    )?.[1]
    if (theme?.toLowerCase() !== token.main?.toLowerCase())
      problems.push(
        `${BRAND}  themeColor must equal the standard --main in ${TOKENS}`,
      )
    const listed = read(BRAND).match(/brandColours\s*=\s*\[([^\]]*)\]/)?.[1]
    const codes = [...(listed ?? '').matchAll(/["']([\w-]+)["']/g)].map(
      (m) => m[1],
    )
    if (codes.join() !== [...brands.keys()].join())
      problems.push(
        `${BRAND}  brandColours must list ${[...brands.keys()].join(', ')}, as in ${TOKENS}`,
      )
  }
} else {
  problems.push(`${TOKENS}  is missing`)
}

if (problems.length) {
  console.error(
    `Design check: ${problems.length} problem(s)\n` +
      problems.map((p) => `  ${p}`).join('\n'),
  )
  process.exit(1)
}
console.log(`Design check passed (${code.length} files).`)
