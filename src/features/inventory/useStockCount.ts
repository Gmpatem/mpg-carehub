import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { useCountStockData } from '@/db/stock'
import { digitsOf, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useStockDraft } from '@/features/inventory/useStockDraft'
import { useSubmitLock } from '@/lib/useSubmitLock'
import type { StockLocation } from '@/rules/stock'
import { countSummary } from '@/rules/stockDesk'
import type { CountDiffReason } from '@/sync/ops/stock.count'
import { recordStockCountOp } from '@/sync/stockApply'

interface CountEntry {
  countedStr: string
  /** What the system said when this count was typed. */
  expectedAtType: number
  /** The first count, kept from the moment the system values were shown. */
  firstCountedStr?: string
  reason?: CountDiffReason | ''
}

/** A batch that stands on the shelf and that the system does not know. */
export interface AddedBatch {
  batchId: string
  productId: string
  productName: string
  unitName: string
  batchNumber: string
  expiryDate: string
}

interface PlaceCount {
  note: string
  counts: Record<string, CountEntry>
  extras: AddedBatch[]
  compared: boolean
}

interface CountDraft {
  location: StockLocation
  /** The count of the store and the one of the pharmacy do not mix. */
  places: Record<StockLocation, PlaceCount>
}

const SCREEN = 'stock.count'
const EMPTY_PLACE: PlaceCount = {
  note: '',
  counts: {},
  extras: [],
  compared: false,
}
const EMPTY: CountDraft = {
  location: 'store',
  places: { store: EMPTY_PLACE, pharmacy: EMPTY_PLACE },
}

type OldExtra = AddedBatch & CountEntry

/** Also takes the count that an older version of the app had started. */
function readPlace(saved: Record<string, unknown> | undefined): PlaceCount {
  const extras = Array.isArray(saved?.extras)
    ? (saved.extras as OldExtra[])
    : []
  const counts = { ...(saved?.counts as Record<string, CountEntry>) }
  for (const { batchId, countedStr, firstCountedStr, reason } of extras) {
    if (countedStr) {
      counts[batchId] = {
        countedStr,
        firstCountedStr,
        reason,
        expectedAtType: 0,
      }
    }
  }
  return {
    note: typeof saved?.note === 'string' ? saved.note : '',
    counts,
    extras: extras.map((e) => ({
      batchId: e.batchId,
      productId: e.productId,
      productName: e.productName,
      unitName: e.unitName ?? '',
      batchNumber: e.batchNumber,
      expiryDate: e.expiryDate,
    })),
    compared: saved?.compared === true,
  }
}

function readDraft(saved: Record<string, unknown>): CountDraft {
  const location = saved.location === 'pharmacy' ? 'pharmacy' : 'store'
  const places = saved.places as
    Record<StockLocation, Record<string, unknown>> | undefined
  return {
    location,
    places: places
      ? {
          store: readPlace(places.store),
          pharmacy: readPlace(places.pharmacy),
        }
      : { ...EMPTY.places, [location]: readPlace(saved) },
  }
}

const isStarted = (place: PlaceCount) =>
  Object.keys(place.counts).length > 0 ||
  place.extras.length > 0 ||
  Boolean(place.note)

export interface CountRow {
  batchId: string
  productId: string
  name: string
  unitName: string
  packSize: number
  packName: string
  batchNumber: string | null
  expiryDate: string | null
  isNotKnown: boolean
  /** What the system says is there now. Shown only after comparing. */
  system: number
  entry: CountEntry | undefined
  counted: number | null
}

/** One count: typed first, then compared with the system, then saved. */
export function useStockCount(store: Store) {
  const { t } = useTranslation('inventory')
  const { draft, latest, loaded, change, discard } = useStockDraft<CountDraft>({
    store,
    screen: SCREEN,
    empty: EMPTY,
    read: readDraft,
    hasContent: (d) =>
      isStarted(d.places.store) || isStarted(d.places.pharmacy),
  })
  const { location } = draft
  const place = draft.places[location]
  const data = useCountStockData(store.hospitalCode, location)
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const changePlace = (patch: (now: PlaceCount) => Partial<PlaceCount>) => {
    const { location: at, places } = latest.current
    change({
      places: { ...places, [at]: { ...places[at], ...patch(places[at]) } },
    })
  }

  const rows = useMemo<CountRow[]>(() => {
    const read = (batchId: string) => {
      const entry = place.counts[batchId]
      return {
        entry,
        counted: entry?.countedStr ? digitsOf(entry.countedStr) : null,
      }
    }
    const known = (data ?? []).map((r) => ({
      batchId: r.batch.id,
      productId: r.product.id,
      name: productName(r.product),
      unitName: r.product.smallest_unit_name,
      packSize: r.packSize,
      packName: r.packName,
      batchNumber: r.batch.batch_number ?? null,
      expiryDate: r.batch.expiry_date ?? null,
      isNotKnown: Boolean(r.batch.is_not_known),
      system: r.appQty,
      ...read(r.batch.id),
    }))
    const ids = new Set(known.map((r) => r.batchId))
    const added = place.extras
      .filter((e) => !ids.has(e.batchId))
      .map((e) => ({
        ...e,
        name: e.productName,
        packSize: 1,
        packName: '',
        isNotKnown: false,
        system: 0,
        ...read(e.batchId),
      }))
    return [...known, ...added]
  }, [data, place])

  const counted = rows.filter((r) => r.counted !== null)
  const summary = countSummary(
    counted.map((r) => ({
      counted: r.counted!,
      system: r.system,
      systemAtCompare: r.entry!.expectedAtType,
      reason: r.entry!.reason || null,
    })),
  )

  const setCount = (row: CountRow, countedStr: string) =>
    changePlace(({ counts }) => {
      const before = counts[row.batchId]
      const next = { ...counts }
      if (!countedStr && !before?.firstCountedStr) delete next[row.batchId]
      else {
        next[row.batchId] = {
          ...before,
          countedStr,
          expectedAtType: row.system,
        }
      }
      return { counts: next }
    })

  const setReason = (batchId: string, reason: CountDiffReason) =>
    changePlace(({ counts }) => ({
      counts: { ...counts, [batchId]: { ...counts[batchId]!, reason } },
    }))

  const addBatch = (batch: AddedBatch, countedStr: string) =>
    changePlace(({ counts, extras }) => ({
      extras: [...extras.filter((e) => e.batchId !== batch.batchId), batch],
      counts: {
        ...counts,
        [batch.batchId]: {
          ...counts[batch.batchId],
          countedStr,
          expectedAtType:
            rows.find((r) => r.batchId === batch.batchId)?.system ?? 0,
        },
      },
    }))

  /** From here on the first counts are fixed: the report shows them later. */
  const compare = () => {
    setChecked(false)
    changePlace(({ counts }) => ({
      compared: true,
      counts: Object.fromEntries(
        Object.entries(counts).map(([id, entry]) => [
          id,
          {
            ...entry,
            firstCountedStr: entry.firstCountedStr || entry.countedStr,
          },
        ]),
      ),
    }))
  }

  const save = (onSaved: () => void) => {
    setChecked(true)
    if (!store.clinicId || counted.length === 0 || summary.reasonsMissing > 0) {
      return
    }
    const other = draft.places[location === 'store' ? 'pharmacy' : 'store']
    void runLocked(async () => {
      await recordStockCountOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        clearDraftScreen: isStarted(other) ? undefined : SCREEN,
        payload: {
          document_id: crypto.randomUUID(),
          location,
          doc_date: store.today,
          note: place.note.trim() || null,
          lines: counted.map((r) => ({
            product_id: r.productId,
            batch_id: r.batchId,
            movement_id: crypto.randomUUID(),
            line_id: crypto.randomUUID(),
            expected_quantity: r.system,
            first_counted_quantity: digitsOf(
              r.entry!.firstCountedStr || r.entry!.countedStr,
            ),
            counted_quantity: r.counted!,
            reason: r.counted !== r.system ? r.entry!.reason || null : null,
            batch_number: r.batchNumber,
            expiry_date: r.expiryDate,
            is_not_known: r.isNotKnown,
          })),
        },
      })
      if (isStarted(other)) changePlace(() => EMPTY_PLACE)
      appFeedback.showToast({
        message: t('count.savedToast', { count: summary.different }),
      })
      onSaved()
    })
  }

  return {
    loading: !data || !loaded,
    location,
    note: place.note,
    compared: place.compared && counted.length > 0,
    rows,
    counted,
    summary,
    checked,
    submitting,
    setLocation: (next: StockLocation) => change({ location: next }),
    setNote: (note: string) => changePlace(() => ({ note })),
    setCount,
    setReason,
    addBatch,
    compare,
    edit: () => changePlace(() => ({ compared: false })),
    discard,
    save,
  }
}

export type StockCount = ReturnType<typeof useStockCount>
