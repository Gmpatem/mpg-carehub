import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { personDraftKey } from '@/db/drafts'
import { computeLiveStockByBatch, findDuplicateDelivery } from '@/db/stock'
import type {
  ProductRecord,
  ProductUnitRecord,
  StockRequestRecord,
} from '@/db/types'
import type { BatchStockCandidate, StockLocation } from '@/rules/stock'

export type StockDraftScreen = 'stock.receive' | 'stock.send_out'
export type StockCountDraftScreen = 'stock.count'

export interface StockDraftSummary {
  screen: StockDraftScreen | StockCountDraftScreen
  count: number
  data: Record<string, unknown>
}

const DRAFT_SCREENS = [
  'stock.receive',
  'stock.send_out',
  'stock.count',
] as const

function draftSize(data: Record<string, unknown>): number {
  if (Array.isArray(data.lines)) return data.lines.length
  const places =
    data.places && typeof data.places === 'object'
      ? Object.values(data.places as Record<string, unknown>)
      : [data]
  return places.reduce<number>((sum, place) => {
    const { counts, extras } = (place ?? {}) as Record<string, unknown>
    const typed =
      counts && typeof counts === 'object' ? Object.keys(counts).length : 0
    // An older version kept the counts of added batches beside the others.
    const added = Array.isArray(extras)
      ? extras.filter((e) => (e as { countedStr?: string }).countedStr)
      : []
    return sum + typed + added.length
  }, 0)
}

/** Work of this person in the store that was started and not saved. */
export function useStockDrafts(
  code: string,
  staffId: string,
): StockDraftSummary[] {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(staffId)
  return (
    useLiveQuery(async () => {
      if (!valid) return []
      const found = await getHospitalDb(normalized).drafts.bulkGet(
        DRAFT_SCREENS.map((s) => personDraftKey(staffId, s)),
      )
      return found.flatMap((draft, at) => {
        if (!draft) return []
        const count = draftSize(draft.data)
        const started = Boolean(draft.data.supplier) || count > 0
        return started
          ? [{ screen: DRAFT_SCREENS[at]!, count, data: draft.data }]
          : []
      })
    }, [normalized, valid, staffId]) ?? []
  )
}

/** Names that took stock for a department before, to choose from. */
export function useTakenByNames(
  code: string,
  clinicId: string,
  department: string | null,
): string[] {
  const normalized = normalizeHospitalCode(code)
  const valid =
    isValidHospitalCode(normalized) && Boolean(clinicId && department)
  return (
    useLiveQuery(async () => {
      if (!valid) return []
      const docs = await getHospitalDb(normalized)
        .stock_documents.where('clinic_id')
        .equals(clinicId)
        .and(
          (d) =>
            d.kind === 'given' &&
            d.department === department &&
            Boolean(d.taken_by?.trim()),
        )
        .toArray()
      return [...new Set(docs.map((d) => d.taken_by!.trim()))]
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 6)
    }, [normalized, valid, clinicId, department]) ?? []
  )
}

export type BatchesByProduct = ReadonlyMap<string, BatchStockCandidate[]>

/** Batches of a few products with what lies at one place now. */
export function useBatchesAt(
  code: string,
  productIds: readonly string[],
  location: StockLocation,
): BatchesByProduct | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  const key = [...new Set(productIds)].sort().join(',')
  return useLiveQuery(async () => {
    const found = new Map<string, BatchStockCandidate[]>()
    if (!valid || !key) return found
    const ids = key.split(',')
    const db = getHospitalDb(normalized)
    const [batches, live] = await Promise.all([
      db.batches.where('product_id').anyOf(ids).toArray(),
      computeLiveStockByBatch(db, ids),
    ])
    for (const id of ids) found.set(id, [])
    for (const b of batches) {
      found.get(b.product_id)?.push({
        batch_id: b.id,
        batch_number: b.batch_number ?? null,
        expiry_date: b.expiry_date ?? null,
        is_not_known: Boolean(b.is_not_known),
        quantity: live.get(b.id)?.[location] ?? 0,
      })
    }
    return found
  }, [normalized, valid, key, location])
}

export interface ProductWithUnits {
  product: ProductRecord
  units: ProductUnitRecord[]
}

async function readProducts(
  code: string,
  productIds: readonly string[],
): Promise<ProductWithUnits[]> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const [products, units] = await Promise.all([
    db.products.bulkGet([...productIds]),
    db.product_units
      .where('product_id')
      .anyOf([...productIds])
      .toArray(),
  ])
  return products.flatMap((product) =>
    product
      ? [
          {
            product,
            units: units
              .filter((u) => u.product_id === product.id && u.active)
              .sort((a, b) => a.size - b.size),
          },
        ]
      : [],
  )
}

/** Products already there with a name like the one that is typed. */
export function useSimilarProducts(
  code: string,
  name: string,
): ProductWithUnits[] {
  const normalized = normalizeHospitalCode(code)
  const typed = name.trim().toLowerCase()
  const valid = isValidHospitalCode(normalized) && typed.length >= 3
  return (
    useLiveQuery(async () => {
      if (!valid) return []
      const products = await getHospitalDb(normalized).products.toArray()
      const ids = products
        .filter((p) => {
          const known = p.name.toLowerCase()
          return known.includes(typed) || typed.includes(known)
        })
        .slice(0, 5)
        .map((p) => p.id)
      return readProducts(normalized, ids)
    }, [normalized, valid, typed]) ?? []
  )
}

export async function readProductWithUnits(
  code: string,
  productId: string,
): Promise<ProductWithUnits | null> {
  return (await readProducts(code, [productId]))[0] ?? null
}

/** A request of the pharmacy with the products it asks for. */
export async function readRequestToSend(
  code: string,
  requestId: string,
): Promise<{
  request: StockRequestRecord
  lines: (ProductWithUnits & { quantity: number })[]
} | null> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const request = await db.stock_requests.get(requestId)
  if (!request) return null
  const products = await readProducts(
    code,
    request.lines.map((l) => l.product_id),
  )
  return {
    request,
    lines: request.lines.flatMap((line) => {
      const found = products.find((p) => p.product.id === line.product_id)
      return found ? [{ ...found, quantity: line.quantity }] : []
    }),
  }
}

export function useProduct(
  code: string,
  productId: string,
): ProductRecord | null | undefined {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized) && Boolean(productId)
  return useLiveQuery(
    async () =>
      valid
        ? ((await getHospitalDb(normalized).products.get(productId)) ?? null)
        : null,
    [normalized, valid, productId],
  )
}

/** Words already used for the products of this hospital, to choose from. */
export function useProductWords(code: string): {
  categories: string[]
  packNames: string[]
} {
  const normalized = normalizeHospitalCode(code)
  const valid = isValidHospitalCode(normalized)
  return (
    useLiveQuery(async () => {
      if (!valid) return { categories: [], packNames: [] }
      const db = getHospitalDb(normalized)
      const [products, units] = await Promise.all([
        db.products.toArray(),
        db.product_units.toArray(),
      ])
      const distinct = (words: string[]) => [
        ...new Set(words.map((w) => w.trim()).filter(Boolean)),
      ]
      return {
        categories: distinct(products.map((p) => p.category)),
        packNames: distinct(
          units
            .filter((u) => u.active && u.size > 1 && !/\d/.test(u.name))
            .map((u) => u.name),
        ),
      }
    }, [normalized, valid]) ?? { categories: [], packNames: [] }
  )
}

/** Day of a delivery with the same supplier and invoice, if one is saved. */
export function useDuplicateDelivery(
  code: string,
  supplier: string,
  invoice: string,
): string | null {
  return (
    useLiveQuery(
      async () =>
        (await findDuplicateDelivery(code, supplier, invoice))?.doc_date ??
        null,
      [code, supplier, invoice],
    ) ?? null
  )
}
