import type { ProductRecord } from '@/db/types'
import {
  formatDayMonthRecent,
  formatExpiryInWords,
  formatInteger,
  formatTime,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { shiftReference, unitForCount } from '@/rules/dispense'

type Translate = (key: string, options: Record<string, unknown>) => string
type Lang = 'en' | 'fr'

export function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "Paracetamol 500 mg" */
export function productName(
  product: Pick<ProductRecord, 'name' | 'strength'>,
): string {
  return [product.name, product.strength].filter(Boolean).join(' ')
}

/** "500 mg · Tablet", under the name of a product. */
export function productDetail(
  product: Pick<
    ProductRecord,
    'strength' | 'form' | 'smallest_unit_name' | 'category'
  >,
): string {
  return [
    product.strength,
    capital(product.form || product.smallest_unit_name || product.category),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "Pack of 100", or only the name when it says the size already. */
export function unitWords(
  t: Translate,
  unit: { name: string; size: number },
): string {
  return unit.size > 1 && !/\d/.test(unit.name)
    ? t('inventory:unitOf', { unit: capital(unit.name), size: unit.size })
    : capital(unit.name)
}

/** "1,240 tablets" */
export function countWords(count: number, unitName: string, lang: Lang) {
  return `${formatInteger(count, lang)} ${unitForCount(unitName, count, lang)}`
}

/** "PC-2604 · Apr 2028" */
export function batchWords(
  t: Translate,
  batch: {
    batch_number?: string | null
    expiry_date?: string | null
    is_not_known?: boolean
  },
  lang: Lang,
): string {
  if (batch.is_not_known) return t('inventory:batchNotKnown', {})
  return (
    [
      batch.batch_number,
      batch.expiry_date ? formatExpiryInWords(batch.expiry_date, lang) : '',
    ]
      .filter(Boolean)
      .join(' · ') || t('inventory:noBatchNumber', {})
  )
}

export function digitsOf(text: string): number {
  return Math.trunc(Number(text.replace(/\D+/g, '') || '0'))
}

/** "Pack of 100 tablets", where the pack stands on its own. */
export function packWithPieces(
  t: Translate,
  unit: { name: string; size: number },
  smallestUnitName: string,
  lang: Lang,
): string {
  if (unit.size <= 1) return capital(unit.name)
  return t('inventory:unitOf', {
    unit: capital(unit.name.replace(/\s*\(?\d+\)?\s*$/, '') || unit.name),
    size: `${unit.size} ${unitForCount(smallestUnitName, unit.size, lang)}`,
  })
}

/** Puts the slash in "042029" while somebody types a month and a year. */
export function expiryText(typed: string, before: string): string {
  const clean = typed.replace(/[^\d/]/g, '')
  const adding = clean.length > before.length
  return adding && /^\d{2}$/.test(clean)
    ? `${clean}/`
    : clean.replace(/^(\d{2})(\d{1,4})$/, '$1/$2').replace(/\/{2,}/, '/')
}

/** "Today · 10:26", or "26 Dec · 09:10" for an earlier day. */
export function whenWords(
  t: Translate,
  iso: string,
  lang: Lang,
  timeZone: string | null,
): string {
  const isToday =
    todayIsoDateInTimeZone(new Date(iso), timeZone) ===
    todayIsoDateInTimeZone(new Date(), timeZone)
  return [
    isToday
      ? t('inventory:today', {})
      : formatDayMonthRecent(iso, lang, timeZone),
    formatTime(iso, lang, timeZone),
  ].join(' · ')
}

/** Number that both sides of a request can say on the phone. */
export const requestNumber = (id: string) => shiftReference('REQ', id)

/** "+120" or "−3", with the sign of a figure that is written, not computed. */
export function signed(value: number, lang: Lang): string {
  const figure = formatInteger(Math.abs(value), lang)
  return value > 0 ? `+${figure}` : value < 0 ? `−${figure}` : figure
}
