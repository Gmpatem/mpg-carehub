import {
  isExpiryPassed,
  isExpirySoon,
  resolveUnitSellingPrice,
  selectBatchesForOutflow,
  type BatchAllocation,
  type BatchSelectionResult,
  type BatchStockCandidate,
} from '@/rules/stock'

/** A pack of a drug, as far as these rules need it. */
interface PackUnit {
  id: string
  name: string
  size: number
  selling_price: number | null
}

/** A drug chosen for a patient that is not on the bill yet. */
export interface DrugPick<U extends PackUnit = PackUnit> {
  itemId: string
  productId: string
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  unitPrice: number | null
  smallestUnitName?: string
  units?: U[]
  quantity: number
}

/** Another pack of the same drug, with the price of that pack. */
export function pickWithUnit<P extends DrugPick>(pick: P, unitId: string): P {
  const units = pick.units ?? []
  const unit = units.find((u) => u.id === unitId)
  if (!unit) return pick
  return {
    ...pick,
    unitId: unit.id,
    unitName: unit.name,
    unitSize: unit.size,
    unitPrice: resolveUnitSellingPrice(units, unit.id).price,
  }
}

/** A drug that is already chosen gets more of the pack its row shows. */
export function addPick<P extends DrugPick>(
  picks: readonly P[],
  incoming: P,
): { picks: P[]; pick: P; raised: boolean } {
  const existing = picks.find((p) => p.productId === incoming.productId)
  if (!existing) {
    return { picks: [...picks, incoming], pick: incoming, raised: false }
  }
  const raised = {
    ...existing,
    quantity: existing.quantity + incoming.quantity,
  }
  return {
    picks: picks.map((p) => (p.itemId === existing.itemId ? raised : p)),
    pick: raised,
    raised: true,
  }
}

export function picksTotal(picks: readonly DrugPick[]): number {
  return picks.reduce(
    (sum, p) => sum + (p.unitPrice === null ? 0 : p.unitPrice * p.quantity),
    0,
  )
}

export function smallestOfPick(pick: DrugPick): number {
  return pick.quantity * Math.max(1, pick.unitSize)
}

/**
 * Batches for one row. A batch the pharmacist picked is used first; the rest
 * follows the shared rule, earliest expiry first and never an expired one.
 * `used` holds what earlier rows of the same patient already take.
 */
export function allocateForRow(input: {
  batches: readonly BatchStockCandidate[]
  quantity: number
  todayIso: string
  notKnownBatchId: string
  pickedBatchId?: string
  used?: ReadonlyMap<string, number>
}): BatchSelectionResult {
  const { quantity, todayIso, notKnownBatchId, pickedBatchId, used } = input
  const batches = input.batches.map((b) => ({
    ...b,
    quantity: b.quantity - (used?.get(b.batch_id) ?? 0),
  }))
  const need = Math.max(1, quantity)
  const byRule = selectBatchesForOutflow(
    batches,
    need,
    todayIso,
    notKnownBatchId,
  )
  const noneInDate = !input.batches.some(
    (b) =>
      !b.is_not_known &&
      b.quantity > 0 &&
      !isExpiryPassed(b.expiry_date, todayIso),
  )
  const result: BatchSelectionResult = {
    ...byRule,
    noneInDate,
    shortfall: quantity > 0 ? byRule.shortfall : 0,
  }
  const picked = batches.find((b) => b.batch_id === pickedBatchId)
  if (
    !picked ||
    picked.is_not_known ||
    isExpiryPassed(picked.expiry_date, todayIso)
  ) {
    return result
  }
  const fromPicked = Math.min(Math.max(0, picked.quantity), need)
  if (fromPicked === 0) return result
  const rest = need - fromPicked
  const allocations: BatchAllocation[] = [
    { ...picked, is_not_known: false, quantity: fromPicked },
  ]
  if (rest > 0) {
    const others = selectBatchesForOutflow(
      batches.filter((b) => b.batch_id !== picked.batch_id),
      rest,
      todayIso,
      notKnownBatchId,
    )
    allocations.push(...others.allocations)
  }
  return { ...result, allocations }
}

/** One bill line or added drug that still has to be handed over. */
export interface DispenseRowInput {
  id: string
  productId: string
  /** Smallest units that may be given now. */
  left: number
  giveNow: number
}

export interface DispenseRowStock {
  allocations: BatchAllocation[]
  noneInDate: boolean
  skippedExpired: boolean
  expiresSoon: boolean
  shortfall: number
  availableInDate: number
}

/** Batches for all rows of one patient: two rows never take the same tablet. */
export function allocateRows(input: {
  rows: readonly DispenseRowInput[]
  batchesByProduct: ReadonlyMap<string, readonly BatchStockCandidate[]>
  pickedBatches: Readonly<Record<string, string>>
  todayIso: string
  expiryWarningDays: number
  notKnownBatchId: (productId: string) => string
}): Map<string, DispenseRowStock> {
  const used = new Map<string, number>()
  const out = new Map<string, DispenseRowStock>()
  for (const row of input.rows) {
    const chosen = allocateForRow({
      batches: input.batchesByProduct.get(row.productId) ?? [],
      quantity: row.giveNow,
      todayIso: input.todayIso,
      notKnownBatchId: input.notKnownBatchId(row.productId),
      pickedBatchId: input.pickedBatches[row.id],
      used,
    })
    if (row.giveNow > 0) {
      for (const a of chosen.allocations) {
        used.set(a.batch_id, (used.get(a.batch_id) ?? 0) + a.quantity)
      }
    }
    const expiry = chosen.allocations[0]?.expiry_date
    out.set(row.id, {
      allocations: chosen.allocations,
      noneInDate: chosen.noneInDate,
      skippedExpired: chosen.skippedExpired,
      expiresSoon: Boolean(
        expiry && isExpirySoon(expiry, input.todayIso, input.expiryWarningDays),
      ),
      shortfall: chosen.shortfall,
      availableInDate: chosen.availableInDate,
    })
  }
  return out
}

/** Added after money was taken, so the patient has not paid for it yet. */
export function isAddedAfterPayment(input: {
  createdAt: string
  lastPaymentAt: string | null
  balance: number
}): boolean {
  return Boolean(
    input.balance > 0 &&
    input.lastPaymentAt &&
    input.createdAt > input.lastPaymentAt,
  )
}

/** "10 tablets", "1 tablet", "3 boxes", "2 comprimés". Codes stay as they are. */
export function unitForCount(
  unitName: string,
  count: number,
  lang: 'en' | 'fr',
): string {
  const name = unitName.trim()
  const single = lang === 'fr' ? Math.abs(count) < 2 : count === 1
  if (single || !/^\p{L}{3,}$/u.test(name)) return name
  if (lang === 'fr') {
    if (/[sxz]$/i.test(name)) return name
    return /(eau|eu)$/i.test(name) ? `${name}x` : `${name}s`
  }
  if (/s$/i.test(name)) return name
  if (/(x|ch|sh|z)$/i.test(name)) return `${name}es`
  return `${name}s`
}

/** A count in the pack it was billed in when that is a whole number. */
export function countWithUnit(
  smallest: number,
  pack: { unitName: string; unitSize: number; smallestUnitName: string },
  lang: 'en' | 'fr',
): string {
  const size = Math.max(1, Math.trunc(pack.unitSize))
  const inPacks = size > 1 && smallest % size === 0
  const count = inPacks ? smallest / size : smallest
  const unit = inPacks ? pack.unitName : pack.smallestUnitName
  return `${count} ${unitForCount(unit, count, lang)}`
}

export interface ShiftProductRow {
  id: string
  productId: string
  name: string
  unitName: string
  givenOut: number
  takenBack: number
  removed: number
  /** Codes such as "damaged", or what was typed. */
  reasons: string[]
}

export interface ShiftMovement {
  kind: string
  product_id: string
  quantity: number
  reason?: string | null
  created_at: string
}

/** What one pharmacist gave out, took back and removed, per product. */
export function shiftProductRows(
  movements: readonly ShiftMovement[],
  nameOf: (productId: string) => { name: string; unitName: string },
): { rows: ShiftProductRow[]; periodFrom: string | null } {
  const byProduct = new Map<string, ShiftProductRow>()
  let periodFrom: string | null = null
  for (const m of movements) {
    if (m.kind !== 'dispense' && m.kind !== 'return' && m.kind !== 'removed') {
      continue
    }
    if (!periodFrom || m.created_at < periodFrom) periodFrom = m.created_at
    const row = byProduct.get(m.product_id) ?? {
      id: m.product_id,
      productId: m.product_id,
      ...nameOf(m.product_id),
      givenOut: 0,
      takenBack: 0,
      removed: 0,
      reasons: [],
    }
    const count = Math.abs(m.quantity)
    if (m.kind === 'dispense') row.givenOut += count
    else if (m.kind === 'return') row.takenBack += count
    else {
      row.removed += count
      if (m.reason && !row.reasons.includes(m.reason)) {
        row.reasons.push(m.reason)
      }
    }
    byProduct.set(m.product_id, row)
  }
  return {
    rows: [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name)),
    periodFrom,
  }
}

export function shiftProductCounts(rows: readonly ShiftProductRow[]) {
  return {
    dispensed: rows.filter((r) => r.givenOut > 0).length,
    returned: rows.filter((r) => r.takenBack > 0).length,
    removed: rows.filter((r) => r.removed > 0).length,
  }
}

/** Short number to name a closed shift by, the same on every computer. */
export function shiftReference(prefix: string, shiftId: string): string {
  const number = Number.parseInt(shiftId.replace(/\W/g, '').slice(0, 8), 16)
  return `${prefix}-${String((number || 0) % 10_000).padStart(4, '0')}`
}

export interface HandoverCandidate {
  id: string
  pharmacist_id: string
  closed_at: string
  note: string | null
}

/**
 * Closed shifts that the person who starts now has not seen, newest first.
 * A shift without a note that ended before their own last one says nothing new.
 */
export function unseenHandovers<T extends HandoverCandidate>(input: {
  shifts: readonly T[]
  staffId: string
  seenIds: ReadonlySet<string>
  dayStartIso: string
}): T[] {
  const { shifts, staffId, seenIds, dayStartIso } = input
  const ownLast = shifts
    .filter((s) => s.pharmacist_id === staffId)
    .reduce((last, s) => (s.closed_at > last ? s.closed_at : last), '')
  return shifts
    .filter((s) => {
      if (seenIds.has(s.id)) return false
      if (s.pharmacist_id === staffId) {
        return Boolean(s.note) && s.closed_at < dayStartIso
      }
      return Boolean(s.note) || s.closed_at > ownLast
    })
    .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
}
