import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import type { OpeningCountRowData } from '@/db/stock'
import { digitsOf, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  parseExpiryMonthYear,
  type StockLocation,
} from '@/rules/stock'
import { recordStockOpeningOp } from '@/sync/stockApply'

interface OpeningDraft {
  store: string
  pharmacy: string
  batch: string
  expiry: string
}
type OpeningError = 'count' | 'expiry' | 'saved'

const EMPTY: OpeningDraft = { store: '', pharmacy: '', batch: '', expiry: '' }

export interface OpeningRow {
  key: string
  isExtra: boolean
  data: OpeningCountRowData
  /** What is typed; a row without it is saved already. */
  draft?: OpeningDraft
  saved?: OpeningCountRowData['opened'][number]
  error?: OpeningError
}

/** Typed rows of the opening counts, and saving one of them. */
export function useOpeningRows(store: Store) {
  const { t } = useTranslation('inventory')
  const [drafts, setDrafts] = useState<Record<string, OpeningDraft>>({})
  const [errors, setErrors] = useState<
    Record<string, OpeningError | undefined>
  >({})
  const [extras, setExtras] = useState<{ key: string; productId: string }[]>([])
  /** Products of this visit stay in the list after they are saved. */
  const [savedDocs, setSavedDocs] = useState<Record<string, string>>({})
  const [lastProductId, setLastProductId] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const rowsOf = (products: readonly OpeningCountRowData[]): OpeningRow[] =>
    products.flatMap((data) => {
      const id = data.product.id
      const rows: OpeningRow[] = data.opened.map((saved) => ({
        key: `${id}:${saved.batchId}`,
        isExtra: false,
        data,
        saved,
      }))
      if (data.needsCount) {
        rows.push({
          key: id,
          isExtra: false,
          data,
          draft: drafts[id] ?? EMPTY,
          error: errors[id],
        })
      } else if (rows.length === 0) {
        // Stock came in another way, so there is nothing to type here.
        rows.push({ key: id, isExtra: false, data })
      }
      for (const { key, productId } of extras) {
        if (productId !== id) continue
        rows.push({
          key,
          isExtra: true,
          data,
          draft: drafts[key] ?? EMPTY,
          error: errors[key],
        })
      }
      return rows
    })

  const type = (row: OpeningRow, patch: Partial<OpeningDraft>) => {
    setLastProductId(row.data.product.id)
    setErrors((now) => ({ ...now, [row.key]: undefined }))
    setDrafts((now) => ({
      ...now,
      [row.key]: { ...EMPTY, ...now[row.key], ...patch },
    }))
  }

  const addExtra = (productId: string) => {
    setLastProductId(productId)
    setExtras((now) => [...now, { key: crypto.randomUUID(), productId }])
  }
  const removeExtra = (key: string) =>
    setExtras((now) => now.filter((e) => e.key !== key))

  const save = (row: OpeningRow) => {
    const { draft, data } = row
    if (!draft || !store.clinicId) return
    const productId = data.product.id
    const amounts: [StockLocation, number][] = [
      ['store', data.storeClosed ? 0 : digitsOf(draft.store)],
      ['pharmacy', data.pharmacyClosed ? 0 : digitsOf(draft.pharmacy)],
    ]
    const parsed = parseExpiryMonthYear(draft.expiry)
    const batchNumber = draft.batch.trim().toUpperCase() || null
    const batchId = parsed.ok
      ? computeBatchId(store.clinicId, productId, batchNumber, parsed.isoDate)
      : ''
    const error: OpeningError | undefined = amounts.every(([, q]) => q <= 0)
      ? 'count'
      : !parsed.ok
        ? 'expiry'
        : data.opened.some((o) => o.batchId === batchId)
          ? 'saved'
          : undefined
    setErrors((now) => ({ ...now, [row.key]: error }))
    if (error || !parsed.ok) return
    const documentId =
      data.openingDocId ?? savedDocs[productId] ?? crypto.randomUUID()
    void runLocked(async () => {
      await recordStockOpeningOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        payload: {
          document_id: documentId,
          product_id: productId,
          batch_id: batchId,
          batch_number: batchNumber,
          expiry_date: parsed.isoDate,
          doc_date: store.today,
          quantities: amounts
            .filter(([, quantity]) => quantity > 0)
            .map(([location, quantity]) => ({
              location,
              movement_id: crypto.randomUUID(),
              quantity,
            })),
        },
      })
      setSavedDocs((now) => ({ ...now, [productId]: documentId }))
      setLastProductId(productId)
      setDrafts(({ [row.key]: _done, ...rest }) => rest)
      if (row.isExtra) removeExtra(row.key)
      appFeedback.showToast({
        message: t('opening.savedToast', { name: productName(data.product) }),
      })
    })
  }

  return {
    rowsOf,
    type,
    addExtra,
    removeExtra,
    save,
    submitting,
    lastProductId,
    /** Saved or in work here: it stays in sight. */
    touched: (productId: string) =>
      Boolean(savedDocs[productId]) ||
      extras.some((e) => e.productId === productId),
  }
}
