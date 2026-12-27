import { appFeedback } from '@/components/shared/FeedbackHost'
import type { StockCatalogProductOption } from '@/db/stock'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import type { DrugPick } from '@/rules/dispense'
import { pickScannedProductUnit, resolveUnitSellingPrice } from '@/rules/stock'

/** A drug chosen for a patient, before it is on the bill. */
export type DrugDraft = DrugPick<ProductUnitRecord>

type Translate = (key: string, options: Record<string, unknown>) => string

export function productLabel(
  product: Pick<ProductRecord, 'name' | 'strength'>,
): string {
  return [product.name, product.strength].filter(Boolean).join(' ')
}

/** "box (20)", unless the name of the pack says its size already. */
export function packLabel(unit: { name: string; size: number }): string {
  return unit.size > 1 && !new RegExp(`\\b${unit.size}\\b`).test(unit.name)
    ? `${unit.name} (${unit.size})`
    : unit.name
}

/** One pack of a product: the scanned one if it has a price, else one piece. */
export function draftFromProduct(
  product: ProductRecord,
  units: readonly ProductUnitRecord[],
  scannedUnitId?: string,
): DrugDraft | null {
  const sorted = [...units].sort((a, b) => a.size - b.size)
  const unit = pickScannedProductUnit(sorted, scannedUnitId)
  if (!unit) return null
  return {
    itemId: crypto.randomUUID(),
    productId: product.id,
    name: productLabel(product),
    unitId: unit.id,
    unitName: unit.name,
    unitSize: unit.size,
    unitPrice: resolveUnitSellingPrice(sorted, unit.id).price,
    smallestUnitName: product.smallest_unit_name,
    units: sorted,
    quantity: 1,
  }
}

export function draftFromOption(
  option: StockCatalogProductOption,
  scannedUnitId?: string,
): DrugDraft | null {
  return draftFromProduct(option.product, option.units, scannedUnitId)
}

export function showScannedDraft(
  t: Translate,
  pick: DrugDraft,
  raised: boolean,
) {
  appFeedback.showScan({
    kind: 'ok',
    title: raised
      ? t('pharmacy:newList.scanRaised', {
          name: pick.name,
          qty: pick.quantity,
        })
      : pick.unitSize === 1
        ? t('pharmacy:newList.scanAddedPiece', { name: pick.name })
        : t('pharmacy:newList.scanAddedUnit', {
            name: `${pick.name}, ${pick.unitName}`,
          }),
  })
}

/** Lines of a bill, as the saving of a bill or of a dispense takes them. */
export function billItemsOf(
  drafts: readonly DrugDraft[],
  givenAt: string | null,
) {
  return drafts.map((d) => ({
    id: d.itemId,
    kind: 'product' as const,
    service_id: null,
    product_id: d.productId,
    name: d.name,
    unit_name: d.unitName,
    unit_size: d.unitSize,
    quantity: d.quantity,
    unit_price: d.unitPrice,
    amount: d.unitPrice === null ? null : d.unitPrice * d.quantity,
    given_at: givenAt,
  }))
}
