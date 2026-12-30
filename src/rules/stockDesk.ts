import {
  isExpiryPassed,
  isExpirySoon,
  type BatchStockCandidate,
  type StockLocation,
  type StockWarningCode,
} from '@/rules/stock'

/** What the list of the storekeeper says about one product. */
export type StoreStatus = StockWarningCode | 'in_stock'

const STATUS_ORDER: readonly StoreStatus[] = [
  'expired',
  'out_of_stock',
  'expiring',
  'low',
  'stopped',
]

/**
 * States of a product as the store sees them: with nothing left in the store it
 * is out of stock, also while the pharmacy still has some.
 */
export function storeStates(input: {
  storeQty: number
  warnings: readonly StockWarningCode[]
}): StockWarningCode[] {
  const states = input.warnings.filter(
    (w) => w !== 'out_of_stock' && !(w === 'low' && input.storeQty <= 0),
  )
  if (input.storeQty <= 0) states.push('out_of_stock')
  return states
}

/** The one state shown in the row: the most serious first. */
export function storeStatus(states: readonly StockWarningCode[]): StoreStatus {
  return (
    STATUS_ORDER.find((s) => (states as readonly string[]).includes(s)) ??
    'in_stock'
  )
}

/**
 * Size of the pack in which the figures of a delivery line are shown: the pack
 * it was bought in, when every figure is a whole number of packs.
 */
export function deliveryPackSize(
  quantities: readonly number[],
  size: number | null,
): number {
  const safe = Math.max(1, Math.trunc(size ?? 1))
  return quantities.every((q) => q % safe === 0) ? safe : 1
}

export type MovementLineKind =
  | 'delivery'
  | 'sent_to_pharmacy'
  | 'transfer_received'
  | 'transfer_waiting'
  | 'returned_to_store'
  | 'received_back'
  | 'not_arrived'
  | 'dispense'
  | 'return'
  | 'count'
  | 'opening'
  | 'given'
  | 'removed'
  | 'fix_delivery'

export interface MovementInput {
  id: string
  kind: string
  location: StockLocation
  quantity: number
  created_at: string
  created_by: string
  document_id: string | null
}

export interface MovementDocument {
  location: string | null
  doc_date: string
  created_at: string
  transfer_confirmed_at?: string | null
  transfer_confirmed_by?: string | null
}

export interface MovementLine<M extends MovementInput> {
  movement: M
  kind: MovementLineKind
  /** Who did it and when: for a transfer that arrived, who confirmed it. */
  by: string
  at: string
  /** What was left at this place right after it. */
  leftAfter: number
}

function lineKind(
  m: MovementInput,
  doc: MovementDocument | undefined,
): MovementLineKind {
  if (m.kind !== 'transfer') return m.kind as MovementLineKind
  if (doc?.location === 'store') {
    return m.location === 'pharmacy' ? 'returned_to_store' : 'received_back'
  }
  // What the pharmacy did not find in the boxes goes back to the store.
  if ((m.location === 'store') === m.quantity > 0) return 'not_arrived'
  if (m.location === 'store') return 'sent_to_pharmacy'
  return doc?.transfer_confirmed_at ? 'transfer_received' : 'transfer_waiting'
}

/**
 * One line per movement and place, newest first, with what was left there.
 * The movements come newest first, and the figures are what is there now.
 */
export function movementLines<M extends MovementInput>(input: {
  movements: readonly M[]
  documents: ReadonlyMap<string, MovementDocument>
  now: Record<StockLocation, number>
}): MovementLine<M>[] {
  const left = { ...input.now }
  return input.movements.map((movement) => {
    const doc = movement.document_id
      ? input.documents.get(movement.document_id)
      : undefined
    const kind = lineKind(movement, doc)
    const leftAfter = left[movement.location]
    left[movement.location] -= movement.quantity
    const confirmed = kind === 'transfer_received' ? doc : undefined
    return {
      movement,
      kind,
      by: confirmed?.transfer_confirmed_by ?? movement.created_by,
      at: confirmed?.transfer_confirmed_at ?? movement.created_at,
      leftAfter,
    }
  })
}

/** True when a paper was typed in on a later day than the one written on it. */
export function typedLater(docDate: string, savedAt: string): boolean {
  const day = Date.parse(`${docDate}T00:00:00Z`)
  const saved = Date.parse(`${savedAt.slice(0, 10)}T00:00:00Z`)
  return saved - day > 24 * 60 * 60 * 1000
}

export interface CountedLine {
  counted: number
  system: number
  /** What the system said when the count was compared for the first time. */
  systemAtCompare: number
  reason: string | null
}

/** Figures of a count that is compared: right, different and without a reason. */
export function countSummary(lines: readonly CountedLine[]) {
  const different = lines.filter((l) => l.counted !== l.system)
  return {
    counted: lines.length,
    different: different.length,
    matched: lines.length - different.length,
    reasonsMissing: different.filter((l) => !l.reason).length,
  }
}

/** Whole packs and what is left over, to type a count the way it stands there. */
export function splitIntoPacks(
  smallest: number,
  packSize: number,
): { packs: number; pieces: number } {
  const size = Math.max(1, Math.trunc(packSize))
  return { packs: Math.floor(smallest / size), pieces: smallest % size }
}

/** Number or expiry of a batch that should go out before the one in the hand. */
export function earlierBatch(
  batches: readonly BatchStockCandidate[],
  scannedBatchNumber: string | null,
  todayIso: string,
): string | null {
  const wanted = scannedBatchNumber?.trim().toUpperCase()
  if (!wanted) return null
  const usable = batches
    .filter(
      (b) =>
        b.quantity > 0 &&
        b.expiry_date &&
        !isExpiryPassed(b.expiry_date, todayIso),
    )
    .sort((a, b) => a.expiry_date!.localeCompare(b.expiry_date!))
  const scanned = usable.find(
    (b) => b.batch_number?.trim().toUpperCase() === wanted,
  )
  const first = usable[0]
  if (!scanned || !first || first.expiry_date! >= scanned.expiry_date!) {
    return null
  }
  return first.batch_number || first.expiry_date
}

/** What lies at one place, over all batches of a product. */
export function totalOf(batches: readonly { quantity: number }[]): number {
  return batches.reduce((sum, b) => sum + b.quantity, 0)
}

export type BatchState =
  'usable' | 'expiring' | 'expired' | 'empty' | 'not_known'

export function batchState(input: {
  isNotKnown: boolean
  expiryDate: string | null
  quantity: number
  todayIso: string
  expiryWarningDays: number
}): BatchState {
  if (input.isNotKnown) return 'not_known'
  if (input.quantity === 0) return 'empty'
  if (isExpiryPassed(input.expiryDate, input.todayIso)) return 'expired'
  return isExpirySoon(input.expiryDate, input.todayIso, input.expiryWarningDays)
    ? 'expiring'
    : 'usable'
}
