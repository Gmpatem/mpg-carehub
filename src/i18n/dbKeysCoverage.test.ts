import { describe, expect, it } from 'vitest'
import enReports from '@/i18n/en/reports.json'
import frReports from '@/i18n/fr/reports.json'
import enInventory from '@/i18n/en/inventory.json'
import frInventory from '@/i18n/fr/inventory.json'
import { describeOpReason } from '@/sync/opReasonMessages'
import { OP_REASONS } from '@/sync/ops/reasons'

const ISSUE_KINDS = [
  'overpaid',
  'payment_changed_twice',
  'clock_wrong',
  'stock_below_zero',
  'dispensed_twice',
  'cash_confirmed_twice',
  'transfer_confirmed_twice',
] as const

const MOVEMENT_KINDS = [
  'opening',
  'delivery',
  'fix_delivery',
  // One send-out has a name for each side and each step of it.
  'sent_to_pharmacy',
  'transfer_waiting',
  'transfer_received',
  'returned_to_store',
  'received_back',
  'not_arrived',
  'dispense',
  'return',
  'given',
  'removed',
  'count',
] as const

const COUNT_REASONS = [
  'found_after_recount',
  'given_without_record',
  'broken_or_expired',
  'not_known',
] as const

describe('last-round 14: EN/FR coverage for DB issue, movement, count reason, and op reason codes', () => {
  it('every issue kind has both EN and FR title and body text', () => {
    const enKinds = enReports.issues.kinds as Record<string, string>
    const frKinds = frReports.issues.kinds as Record<string, string>
    for (const k of ISSUE_KINDS) {
      expect(
        enKinds[`${k}_title`],
        `EN missing issues.kinds.${k}_title`,
      ).toBeTruthy()
      expect(
        enKinds[`${k}_body`],
        `EN missing issues.kinds.${k}_body`,
      ).toBeTruthy()
      expect(
        frKinds[`${k}_title`],
        `FR missing issues.kinds.${k}_title`,
      ).toBeTruthy()
      expect(
        frKinds[`${k}_body`],
        `FR missing issues.kinds.${k}_body`,
      ).toBeTruthy()
    }
  })

  it('every stock movement kind has both EN and FR text', () => {
    const enMoves = enInventory.movement as Record<string, string>
    const frMoves = frInventory.movement as Record<string, string>
    for (const k of MOVEMENT_KINDS) {
      expect(enMoves[k], `EN missing movement.${k}`).toBeTruthy()
      expect(frMoves[k], `FR missing movement.${k}`).toBeTruthy()
    }
  })

  it('every stock count diff reason has both EN and FR text', () => {
    const enReasons = enReports.stockChecks.countReasons as Record<
      string,
      string
    >
    const frReasons = frReports.stockChecks.countReasons as Record<
      string,
      string
    >
    for (const k of COUNT_REASONS) {
      expect(enReasons[k], `EN missing countReasons.${k}`).toBeTruthy()
      expect(frReasons[k], `FR missing countReasons.${k}`).toBeTruthy()
    }
  })

  it('every op reason code has non-empty EN and FR text', () => {
    for (const code of OP_REASONS) {
      const enText = describeOpReason(code, 'en')
      const frText = describeOpReason(code, 'fr')
      expect(enText, `EN missing op reason ${code}`).toBeTruthy()
      expect(frText, `FR missing op reason ${code}`).toBeTruthy()
    }
  })
})
