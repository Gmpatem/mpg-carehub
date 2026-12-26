import { uuidV5 } from '@/lib/uuidV5'

export type StockLocation = 'store' | 'pharmacy'
export type StockDepartment =
  'ward' | 'laboratory' | 'theatre' | 'emergency' | 'other'
export type StockRemovalReason =
  'expired' | 'damaged' | 'lost' | 'sent_back_to_supplier' | 'other'
export type StockWarningCode =
  'stopped' | 'expired' | 'out_of_stock' | 'expiring' | 'low'

export function normalizeBatchNumber(
  batchNumber: string | null | undefined,
): string | null {
  const trimmed = (batchNumber ?? '').trim().toUpperCase()
  return trimmed.length > 0 ? trimmed : null
}

const BATCH_UUID_NAMESPACE = '6f1e4c2a-5b7d-4e8f-9a1b-2c3d4e5f6a70'

/**
 * Deterministic UUID v5 for a batch so two offline computers typing the same batch make one record.
 */
export function computeBatchId(
  clinicId: string,
  productId: string,
  batchNumber: string | null | undefined,
  expiryDate: string | null | undefined,
  isNotKnown = false,
): string {
  if (isNotKnown) {
    return uuidV5(
      BATCH_UUID_NAMESPACE,
      `batch:${clinicId}:${productId}:not-known`,
    )
  }
  const num = normalizeBatchNumber(batchNumber) ?? ''
  const exp = (expiryDate ?? '').trim()
  return uuidV5(
    BATCH_UUID_NAMESPACE,
    `batch:${clinicId}:${productId}:${num}:${exp}`,
  )
}

export function computeNotKnownBatchId(
  clinicId: string,
  productId: string,
): string {
  return computeBatchId(clinicId, productId, null, null, true)
}

export function packsToSmallest(quantity: number, unitSize: number): number {
  const safeQty = Math.trunc(quantity)
  const safeSize = Math.max(1, Math.trunc(unitSize))
  return safeQty * safeSize
}

export function formatSmallestAsPacks(
  smallestQty: number,
  packSize: number,
): string {
  const safeSize = Math.max(1, Math.trunc(packSize))
  if (safeSize <= 1) return String(Math.trunc(smallestQty))
  const sign = smallestQty < 0 ? '−' : ''
  const abs = Math.abs(Math.trunc(smallestQty))
  const packs = Math.floor(abs / safeSize)
  const rem = abs % safeSize
  if (packs === 0) return `${sign}${rem}`
  if (rem === 0) return `${sign}${packs} × ${safeSize}`
  return `${sign}${packs} × ${safeSize} + ${rem}`
}

/**
 * Formats stock quantity in boxes and remaining single pieces (Item 13):
 * e.g. 34 with packSize 10 -> "3 boxes + 4", 30 -> "3 boxes", 9 -> "9", 12 -> "1 box + 2".
 */
export function formatBoxesAndPieces(
  smallestQty: number,
  packSize: number,
  labels: { box: string; boxes: string },
): string {
  const safeQty = Math.trunc(smallestQty)
  const safeSize = Math.max(1, Math.trunc(packSize))
  if (safeSize <= 1) return String(safeQty)
  const sign = safeQty < 0 ? '−' : ''
  const abs = Math.abs(safeQty)
  const boxes = Math.floor(abs / safeSize)
  const rem = abs % safeSize
  if (boxes === 0) return `${sign}${rem}`
  const boxWord = boxes === 1 ? labels.box : labels.boxes
  if (rem === 0) return `${sign}${boxes} ${boxWord}`
  return `${sign}${boxes} ${boxWord} + ${rem}`
}

/**
 * Shared scan-unit rule (Item 13):
 * Pick the scanned pack if it has its own selling price; otherwise pick one piece (smallest unit).
 */
export function pickScannedProductUnit<
  T extends { id: string; size: number; selling_price: number | null },
>(units: readonly T[], scannedUnitId?: string | null): T | null {
  if (units.length === 0) return null
  if (scannedUnitId) {
    const matched = units.find((u) => u.id === scannedUnitId)
    if (matched && matched.selling_price !== null) {
      return matched
    }
  }
  const sorted = [...units].sort((a, b) => a.size - b.size)
  return sorted.find((u) => u.size === 1) ?? sorted[0] ?? null
}

/**
 * Shared draft row merging rule (Item 13):
 * Scanning or adding a product that is already on the draft increments its quantity
 * in the unit the row currently shows.
 */
export function mergeProductDraftRow<
  T extends { product_id: string; quantity: number },
>(
  rows: readonly T[],
  incoming: T,
): { rows: T[]; merged: boolean; index: number } {
  const idx = rows.findIndex((r) => r.product_id === incoming.product_id)
  if (idx >= 0) {
    const next = rows.map((r, i) =>
      i === idx ? { ...r, quantity: r.quantity + incoming.quantity } : r,
    )
    return { rows: next, merged: true, index: idx }
  }
  return { rows: [...rows, incoming], merged: false, index: rows.length }
}

export function isExpiryPassed(
  expiryDate: string | null | undefined,
  todayIsoDate: string,
): boolean {
  if (!expiryDate) return false
  return expiryDate < todayIsoDate
}

export function isExpirySoon(
  expiryDate: string | null | undefined,
  todayIsoDate: string,
  warningDays = 90,
): boolean {
  if (!expiryDate) return false
  if (expiryDate < todayIsoDate) return false
  const todayMs = Date.parse(`${todayIsoDate}T00:00:00Z`)
  const expMs = Date.parse(`${expiryDate}T00:00:00Z`)
  if (!Number.isFinite(todayMs) || !Number.isFinite(expMs)) return false
  const diffDays = (expMs - todayMs) / 86_400_000
  return diffDays <= warningDays
}

export function lastDayOfMonthIso(year: number, month1To12: number): string {
  const dt = new Date(Date.UTC(year, month1To12, 0))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseExpiryMonthYear(
  raw: string,
): { ok: true; isoDate: string } | { ok: false; error: 'format' | 'month' } {
  const cleaned = raw.trim().replace(/\s+/g, '')
  const match = /^(\d{1,2})\/(\d{4})$/.exec(cleaned)
  if (!match) return { ok: false, error: 'format' }
  const month = Number(match[1])
  const year = Number(match[2])
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { ok: false, error: 'month' }
  }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { ok: false, error: 'format' }
  }
  return { ok: true, isoDate: lastDayOfMonthIso(year, month) }
}

export function formatExpiryMonthYear(
  isoDate: string | null | undefined,
): string {
  if (!isoDate) return ''
  const match = /^(\d{4})-(\d{2})/.exec(isoDate)
  if (!match) return isoDate
  return `${match[2]}/${match[1]}`
}

export interface BatchStockCandidate {
  batch_id: string
  batch_number: string | null
  expiry_date: string | null
  is_not_known: boolean
  quantity: number
}

export interface BatchAllocation {
  batch_id: string
  batch_number: string | null
  expiry_date: string | null
  is_not_known: boolean
  quantity: number
}

export interface BatchSelectionResult {
  allocations: BatchAllocation[]
  availableInDate: number
  shortfall: number
  skippedExpired: boolean
  noneInDate: boolean
}

/**
 * Shared batch selector for Dispense, Send to pharmacy, and Give to department:
 * - earliest expiry first
 * - never picks an expired batch
 * - splits across multiple batches if one is not enough
 * - if short, takes remainder from the newest unexpired batch
 * - if no unexpired batch exists, uses the "Not known" batch
 */
export function selectBatchesForOutflow(
  batches: readonly BatchStockCandidate[],
  requestedQty: number,
  todayIsoDate: string,
  fallbackNotKnownBatchId: string,
): BatchSelectionResult {
  const safeReq = Math.max(0, Math.trunc(requestedQty))
  const inDatePos: BatchStockCandidate[] = []
  const inDateAll: BatchStockCandidate[] = []
  let skippedExpired = false
  let existingNotKnown: BatchStockCandidate | null = null

  for (const b of batches) {
    if (b.is_not_known) {
      existingNotKnown = b
      continue
    }
    if (isExpiryPassed(b.expiry_date, todayIsoDate)) {
      if (b.quantity > 0) skippedExpired = true
      continue
    }
    inDateAll.push(b)
    if (b.quantity > 0) inDatePos.push(b)
  }

  // Earliest expiry first (null expiry last), tie-break by batch_number then batch_id
  const expKey = (d: string | null) => d ?? '9999-12-31'
  inDatePos.sort((a, b) => {
    const cmp = expKey(a.expiry_date).localeCompare(expKey(b.expiry_date))
    if (cmp !== 0) return cmp
    const nc = (a.batch_number ?? '').localeCompare(b.batch_number ?? '')
    if (nc !== 0) return nc
    return a.batch_id.localeCompare(b.batch_id)
  })

  const availableInDate = inDatePos.reduce((sum, b) => sum + b.quantity, 0)
  const allocations: BatchAllocation[] = []
  let remaining = safeReq

  for (const b of inDatePos) {
    if (remaining <= 0) break
    const take = Math.min(b.quantity, remaining)
    allocations.push({
      batch_id: b.batch_id,
      batch_number: b.batch_number,
      expiry_date: b.expiry_date,
      is_not_known: false,
      quantity: take,
    })
    remaining -= take
  }

  const shortfall = Math.max(0, remaining)
  const noneInDate = inDatePos.length === 0 && safeReq > 0

  if (remaining > 0) {
    if (inDateAll.length > 0) {
      // Shortfall goes against newest unexpired batch
      const newest = [...inDateAll].sort((a, b) => {
        const cmp = expKey(b.expiry_date).localeCompare(expKey(a.expiry_date))
        if (cmp !== 0) return cmp
        return b.batch_id.localeCompare(a.batch_id)
      })[0]
      const existingAlloc = allocations.find(
        (a) => a.batch_id === newest.batch_id,
      )
      if (existingAlloc) {
        existingAlloc.quantity += remaining
      } else {
        allocations.push({
          batch_id: newest.batch_id,
          batch_number: newest.batch_number,
          expiry_date: newest.expiry_date,
          is_not_known: false,
          quantity: remaining,
        })
      }
    } else {
      // None in date -> "Not known" batch
      allocations.push({
        batch_id: existingNotKnown?.batch_id ?? fallbackNotKnownBatchId,
        batch_number: null,
        expiry_date: null,
        is_not_known: true,
        quantity: remaining,
      })
    }
  }

  return {
    allocations,
    availableInDate,
    shortfall,
    skippedExpired,
    noneInDate,
  }
}

export interface LeftToDispenseResult {
  billQtySmallest: number
  takenOffSmallest: number
  dispensedSmallest: number
  returnedSmallest: number
  netDispensedSmallest: number
  leftSmallest: number
  maxTakeOffUnits: number
  returnedNotTakenOffUnits: number
}

export function computeLeftToDispense(input: {
  itemQuantity: number
  unitSize: number
  takenOffUnits: number
  dispensedSmallest: number
  returnedSmallest: number
}): LeftToDispenseResult {
  const size = Math.max(1, Math.trunc(input.unitSize))
  const billQtySmallest = Math.max(0, input.itemQuantity) * size
  const takenOffSmallest = Math.max(0, input.takenOffUnits) * size
  const netDispensedSmallest = input.dispensedSmallest - input.returnedSmallest
  const leftSmallest = Math.max(
    0,
    billQtySmallest - takenOffSmallest - netDispensedSmallest,
  )
  const netBillUnits = Math.max(0, input.itemQuantity - input.takenOffUnits)
  const netDispensedUnitsCeil =
    netDispensedSmallest > 0 ? Math.ceil(netDispensedSmallest / size) : 0
  const maxTakeOffUnits = Math.max(0, netBillUnits - netDispensedUnitsCeil)

  const returnedWholeUnits = Math.floor(
    Math.max(0, input.returnedSmallest) / size,
  )
  const returnedNotTakenOffUnits = Math.min(
    maxTakeOffUnits,
    Math.max(0, returnedWholeUnits - input.takenOffUnits),
  )

  return {
    billQtySmallest,
    takenOffSmallest,
    dispensedSmallest: input.dispensedSmallest,
    returnedSmallest: input.returnedSmallest,
    netDispensedSmallest,
    leftSmallest,
    maxTakeOffUnits,
    returnedNotTakenOffUnits,
  }
}

export function computeProductStockWarnings(input: {
  active: boolean
  storeQty: number
  pharmacyQty: number
  lowStockLevel: number
  batches: readonly {
    expiry_date: string | null
    is_not_known: boolean
    quantity: number
  }[]
  todayIsoDate: string
  expiryWarningDays?: number
}): {
  worst: StockWarningCode | null
  all: StockWarningCode[]
  nearestExpiry: string | null
} {
  const warningDays = input.expiryWarningDays ?? 90
  const totalQty = input.storeQty + input.pharmacyQty
  const all: StockWarningCode[] = []

  if (!input.active) all.push('stopped')

  let hasExpired = false
  let hasExpiring = false
  let nearestExpiry: string | null = null

  for (const b of input.batches) {
    if (b.is_not_known || !b.expiry_date || b.quantity <= 0) continue
    if (!nearestExpiry || b.expiry_date < nearestExpiry) {
      nearestExpiry = b.expiry_date
    }
    if (isExpiryPassed(b.expiry_date, input.todayIsoDate)) {
      hasExpired = true
    } else if (isExpirySoon(b.expiry_date, input.todayIsoDate, warningDays)) {
      hasExpiring = true
    }
  }

  if (hasExpired) all.push('expired')
  if (totalQty <= 0) all.push('out_of_stock')
  if (hasExpiring) all.push('expiring')
  if (
    totalQty > 0 &&
    input.lowStockLevel > 0 &&
    totalQty <= input.lowStockLevel
  ) {
    all.push('low')
  }

  const priority: StockWarningCode[] = [
    'expired',
    'out_of_stock',
    'expiring',
    'low',
    'stopped',
  ]
  const worst = priority.find((p) => all.includes(p)) ?? null
  return { worst, all, nearestExpiry }
}

/**
 * Formats a dispense quantity: shows in bill item unit when it is an exact multiple of unit_size,
 * otherwise in the smallest unit.
 */
export function formatDispenseQuantityLabel(
  smallestQty: number,
  unitName: string,
  unitSize: number,
  smallestUnitName: string,
): string {
  const size = Math.max(1, Math.trunc(unitSize))
  if (size > 1 && smallestQty % size === 0) {
    const units = smallestQty / size
    return `${units} ${unitName}`
  }
  return `${smallestQty} ${smallestUnitName}`
}

/**
 * Computes stock value in whole currency units (rounded once at the end).
 * Cost is kept as typed for cost_unit_size smallest units.
 */
export function computeStockValue(
  rows: readonly {
    quantity: number
    unit_cost: number | null
    cost_unit_size: number | null
  }[],
): { totalValue: number; unknownCostCount: number } {
  let numerator = 0
  let unknownCostCount = 0
  for (const r of rows) {
    if (r.quantity <= 0) continue
    if (r.unit_cost === null || !r.cost_unit_size || r.cost_unit_size <= 0) {
      unknownCostCount += 1
      continue
    }
    numerator += (r.quantity * r.unit_cost) / r.cost_unit_size
  }
  return { totalValue: Math.round(numerator), unknownCostCount }
}

export interface CountThisWeekCandidate {
  productId: string
  /** ISO date/timestamp of last count for this location, or null if never counted. */
  lastCountedAt: string | null
  /** Total estimated value moved in the last 30 days at this location. */
  valueMoved30d: number
  /** Whether a count difference occurred in the last 90 days at this location. */
  hadDiff90d: boolean
}

/**
 * Picks up to 10 products to count this week at one location:
 * - Excludes products counted within the last 7 days.
 * - First 6: highest value moved in the last 30 days (with any 90-day count difference prioritized).
 * - Next 4: not counted for the longest time (never-counted first).
 */
export function pickProductsToCountThisWeek(
  candidates: readonly CountThisWeekCandidate[],
  nowMs: number,
): string[] {
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
  const eligible = candidates.filter((c) => {
    if (!c.lastCountedAt) return true
    const ts = new Date(c.lastCountedAt).getTime()
    return !Number.isFinite(ts) || nowMs - ts >= sevenDaysMs
  })

  if (eligible.length === 0) return []

  const priorityPool = [...eligible].sort((a, b) => {
    if (a.hadDiff90d !== b.hadDiff90d) return a.hadDiff90d ? -1 : 1
    if (b.valueMoved30d !== a.valueMoved30d) {
      return b.valueMoved30d - a.valueMoved30d
    }
    const ta = a.lastCountedAt ? new Date(a.lastCountedAt).getTime() : -Infinity
    const tb = b.lastCountedAt ? new Date(b.lastCountedAt).getTime() : -Infinity
    if (ta !== tb) return ta - tb
    return a.productId.localeCompare(b.productId)
  })

  const chosen: string[] = []
  const chosenSet = new Set<string>()
  for (const c of priorityPool) {
    if (chosen.length >= 6) break
    if (c.hadDiff90d || c.valueMoved30d > 0) {
      chosen.push(c.productId)
      chosenSet.add(c.productId)
    }
  }

  const oldestPool = eligible
    .filter((c) => !chosenSet.has(c.productId))
    .sort((a, b) => {
      const ta = a.lastCountedAt
        ? new Date(a.lastCountedAt).getTime()
        : -Infinity
      const tb = b.lastCountedAt
        ? new Date(b.lastCountedAt).getTime()
        : -Infinity
      if (ta !== tb) return ta - tb
      return a.productId.localeCompare(b.productId)
    })

  for (const c of oldestPool) {
    if (chosen.length >= 10) break
    chosen.push(c.productId)
    chosenSet.add(c.productId)
  }

  return chosen
}

export interface ResolvedUnitPrice {
  price: number | null
  fromPiece: boolean
}

/**
 * Returns a unit's selling price. When a pack/box has no price of its own,
 * falls back to the smallest unit's price multiplied by unit size (marked fromPiece).
 */
export function resolveUnitSellingPrice(
  units: readonly { id: string; size: number; selling_price: number | null }[],
  unitId: string,
): ResolvedUnitPrice {
  const chosen = units.find((u) => u.id === unitId)
  if (!chosen) return { price: null, fromPiece: false }
  if (chosen.selling_price !== null && chosen.selling_price !== undefined) {
    return { price: chosen.selling_price, fromPiece: false }
  }
  if (chosen.size > 1) {
    const piece = units.find((u) => u.size === 1)
    if (
      piece &&
      piece.selling_price !== null &&
      piece.selling_price !== undefined
    ) {
      return { price: piece.selling_price * chosen.size, fromPiece: true }
    }
  }
  return { price: null, fromPiece: false }
}

export interface UndispensedBillLine {
  id: string
  kind: string
  quantity: number
  unit_size: number
  cancelled_at: string | null
  takes_back_item_id?: string | null
}

/** Drugs that are on the bill but were not, or not all, handed over. */
export function listUndispensedItems<T extends UndispensedBillLine>(
  items: readonly T[],
  dispenses: readonly {
    bill_item_id: string
    kind: string
    quantity: number
  }[],
): { item: T; left: LeftToDispenseResult }[] {
  const given = new Map<string, { dispensed: number; returned: number }>()
  for (const d of dispenses) {
    const sum = given.get(d.bill_item_id) ?? { dispensed: 0, returned: 0 }
    if (d.kind === 'dispense') sum.dispensed += d.quantity
    else sum.returned += d.quantity
    given.set(d.bill_item_id, sum)
  }
  const takenOff = new Map<string, number>()
  for (const it of items) {
    if (it.cancelled_at || !it.takes_back_item_id) continue
    takenOff.set(
      it.takes_back_item_id,
      (takenOff.get(it.takes_back_item_id) ?? 0) + Math.abs(it.quantity),
    )
  }
  return items
    .filter(
      (it) =>
        it.kind === 'product' && !it.cancelled_at && !it.takes_back_item_id,
    )
    .map((item) => ({
      item,
      left: computeLeftToDispense({
        itemQuantity: item.quantity,
        unitSize: item.unit_size,
        takenOffUnits: takenOff.get(item.id) ?? 0,
        dispensedSmallest: given.get(item.id)?.dispensed ?? 0,
        returnedSmallest: given.get(item.id)?.returned ?? 0,
      }),
    }))
    .filter((x) => x.left.leftSmallest > 0)
}
