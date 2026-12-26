import { resolveUnitSellingPrice } from '@/rules/stock'

/** A row on a bill that is typed but not saved yet. */
export interface BillDraftUnit {
  id: string
  name: string
  size: number
  selling_price: number | null
}

export interface BillDraftLine {
  id: string
  kind: 'service' | 'product'
  service_id: string | null
  product_id: string | null
  name: string
  unit_id?: string
  unit_name: string
  unit_size: number
  units?: BillDraftUnit[]
  quantity: number
  unit_price: number | null
  given_at: string | null
}

export interface BillDraftOption {
  kind: 'service' | 'product'
  serviceId: string | null
  productId: string | null
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  units?: BillDraftUnit[]
  price: number | null
  /** Set when the item was given earlier than now. */
  givenAt?: string | null
}

const MAX_QUANTITY = 9999

function isSameItem(line: BillDraftLine, opt: BillDraftOption): boolean {
  if (line.kind !== opt.kind) return false
  if (line.given_at !== (opt.givenAt ?? null)) return false
  return opt.kind === 'service'
    ? line.service_id === opt.serviceId
    : line.product_id === opt.productId && line.unit_name === opt.unitName
}

/** Adding the same item again raises its quantity instead of making a row. */
export function addToBillDraft(
  lines: readonly BillDraftLine[],
  opt: BillDraftOption,
  newId: string,
): BillDraftLine[] {
  const found = lines.findIndex((line) => isSameItem(line, opt))
  if (found >= 0) {
    return lines.map((line, idx) =>
      idx === found ? { ...line, quantity: line.quantity + 1 } : line,
    )
  }
  return [
    ...lines,
    {
      id: newId,
      kind: opt.kind,
      service_id: opt.serviceId,
      product_id: opt.productId,
      name: opt.name,
      unit_id: opt.unitId,
      unit_name: opt.unitName,
      unit_size: opt.unitSize,
      units: opt.units,
      quantity: 1,
      unit_price: opt.price,
      given_at: opt.givenAt ?? null,
    },
  ]
}

export function setBillDraftQuantity(
  lines: readonly BillDraftLine[],
  lineId: string,
  quantity: number,
): BillDraftLine[] {
  const next = Math.min(MAX_QUANTITY, Math.max(1, Math.floor(quantity) || 1))
  return lines.map((line) =>
    line.id === lineId ? { ...line, quantity: next } : line,
  )
}

/** Another unit of the same drug brings its own price. */
export function setBillDraftUnit(
  lines: readonly BillDraftLine[],
  lineId: string,
  unitId: string,
): BillDraftLine[] {
  return lines.map((line) => {
    if (line.id !== lineId) return line
    const unit = line.units?.find((u) => u.id === unitId)
    if (!unit) return line
    return {
      ...line,
      unit_id: unit.id,
      unit_name: unit.name,
      unit_size: unit.size,
      unit_price: resolveUnitSellingPrice(line.units ?? [], unit.id).price,
    }
  })
}

export function billDraftSums(lines: readonly BillDraftLine[]): {
  total: number
  missingPrices: number
} {
  let total = 0
  let missingPrices = 0
  for (const line of lines) {
    if (line.unit_price === null) missingPrices += 1
    else total += line.unit_price * line.quantity
  }
  return { total, missingPrices }
}

/** How much of one drug the draft asks for, in its smallest unit. */
export function billDraftSmallestCount(
  lines: readonly BillDraftLine[],
  productId: string,
): number {
  return lines
    .filter((line) => line.product_id === productId)
    .reduce((sum, line) => sum + line.quantity * line.unit_size, 0)
}

/** The rows as they are sent when the bill is saved. */
export function billDraftPayload(
  lines: readonly BillDraftLine[],
  givenAt?: string | null,
) {
  return lines.map((line) => ({
    id: line.id,
    kind: line.kind,
    service_id: line.service_id,
    product_id: line.product_id,
    name: line.name,
    unit_name: line.unit_name,
    unit_size: line.unit_size,
    quantity: line.quantity,
    unit_price: line.unit_price,
    amount: line.unit_price !== null ? line.unit_price * line.quantity : null,
    given_at: givenAt === undefined ? line.given_at : givenAt,
  }))
}
