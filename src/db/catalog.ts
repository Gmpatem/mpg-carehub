import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb, subscribeHospitalDbChanges } from '@/db/database'
import type {
  PendingMarkRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ServiceRecord,
  StockLevelRecord,
} from '@/db/types'

export interface ServicesDataSnapshot {
  services: readonly ServiceRecord[]
  pendingIds: ReadonlySet<string>
  rejectedIds: ReadonlySet<string>
}

export function useHospitalServices(
  code: string,
): ServicesDataSnapshot | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) {
      return {
        services: [],
        pendingIds: new Set<string>(),
        rejectedIds: new Set<string>(),
      }
    }
    const db = getHospitalDb(normalized)
    const [services, marks] = await Promise.all([
      db.services.toArray(),
      db.pending_marks.where('table').equals('services').toArray(),
    ])
    services.sort((a, b) => a.created_at.localeCompare(b.created_at))
    const pendingIds = new Set<string>()
    const rejectedIds = new Set<string>()
    for (const m of marks) {
      if (m.status === 'waiting') pendingIds.add(m.record_id)
      else if (m.status === 'rejected') rejectedIds.add(m.record_id)
    }
    return { services, pendingIds, rejectedIds }
  }, [normalized, valid, remoteTick])
}

export interface CatalogDataSnapshot {
  products: readonly ProductRecord[]
  units: readonly ProductUnitRecord[]
  barcodes: readonly ProductBarcodeRecord[]
  stockLevels: readonly StockLevelRecord[]
  pendingProductIds: ReadonlySet<string>
  rejectedProductIds: ReadonlySet<string>
}

export function useHospitalCatalog(
  code: string,
): CatalogDataSnapshot | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) {
      return {
        products: [],
        units: [],
        barcodes: [],
        stockLevels: [],
        pendingProductIds: new Set<string>(),
        rejectedProductIds: new Set<string>(),
      }
    }
    const db = getHospitalDb(normalized)
    const [products, units, barcodes, stockLevels, marks] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      db.product_barcodes.toArray(),
      db.stock_levels.toArray(),
      db.pending_marks.where('table').equals('products').toArray(),
    ])
    products.sort((a, b) => a.name.localeCompare(b.name))
    const pendingProductIds = new Set<string>()
    const rejectedProductIds = new Set<string>()
    for (const m of marks as PendingMarkRecord[]) {
      if (m.status === 'waiting') pendingProductIds.add(m.record_id)
      else if (m.status === 'rejected') rejectedProductIds.add(m.record_id)
    }
    return {
      products,
      units,
      barcodes,
      stockLevels,
      pendingProductIds,
      rejectedProductIds,
    }
  }, [normalized, valid, remoteTick])
}

export interface ProductDetailSnapshot {
  product: ProductRecord | null
  units: readonly ProductUnitRecord[]
  barcodes: readonly ProductBarcodeRecord[]
  allBarcodes: readonly ProductBarcodeRecord[]
  allProducts: readonly ProductRecord[]
}

export function useProductDetail(
  code: string,
  productId: string,
): ProductDetailSnapshot | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(productId)
  const [remoteTick, setRemoteTick] = useState(0)

  useEffect(() => {
    if (!valid) return
    return subscribeHospitalDbChanges(normalized, () => {
      setRemoteTick((prev) => prev + 1)
    })
  }, [normalized, valid])

  return useLiveQuery(async () => {
    if (!valid) {
      return {
        product: null,
        units: [],
        barcodes: [],
        allBarcodes: [],
        allProducts: [],
      }
    }
    const db = getHospitalDb(normalized)
    const [product, units, barcodes, allBarcodes, allProducts] =
      await Promise.all([
        db.products.get(productId),
        db.product_units.where('product_id').equals(productId).toArray(),
        db.product_barcodes.where('product_id').equals(productId).toArray(),
        db.product_barcodes.toArray(),
        db.products.toArray(),
      ])
    units.sort((a, b) => a.size - b.size)
    return {
      product: product ?? null,
      units,
      barcodes,
      allBarcodes,
      allProducts,
    }
  }, [normalized, valid, productId, remoteTick])
}

export async function findProductLabelByBarcode(
  code: string,
  barcode: string,
): Promise<string | null> {
  const normalized = normalizeHospitalCode(code)
  if (!isValidHospitalCode(normalized) || !barcode) return null
  const db = getHospitalDb(normalized)
  const match = await db.product_barcodes
    .where('code')
    .equals(barcode)
    .filter((b) => b.active)
    .first()
  if (!match) return null
  const prod = await db.products.get(match.product_id)
  if (!prod) return null
  return `${prod.name}${prod.strength ? ` ${prod.strength}` : ''}`
}
