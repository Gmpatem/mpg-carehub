import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import type { ProductWithUnits } from '@/db/stockDesk'
import type { ProductUnitRecord } from '@/db/types'
import { digitsOf, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useStockDraft } from '@/features/inventory/useStockDraft'
import type { ScannedBox } from '@/features/inventory/useStockScan'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  formatExpiryMonthYear,
  isExpiryPassed,
  packsToSmallest,
  parseExpiryMonthYear,
} from '@/rules/stock'
import { recordStockReceiveOp } from '@/sync/stockApply'

export interface ReceiveLine {
  lineId: string
  productId: string
  name: string
  units: ProductUnitRecord[]
  unitId: string
  qtyStr: string
  batchNumber: string
  expiryStr: string
  costStr: string
  batchFromScan?: boolean
  expiryFromScan?: boolean
}

interface ReceiveDraft {
  supplier: string
  invoice: string
  /** Empty means today, also when the pop-up opens again tomorrow. */
  docDate: string
  lines: ReceiveLine[]
}

const SCREEN = 'stock.receive'
const EMPTY: ReceiveDraft = {
  supplier: '',
  invoice: '',
  docDate: '',
  lines: [],
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

export type ReceiveField = 'qtyStr' | 'batchNumber'

/** One delivery while it is typed or scanned, until it is saved. */
export function useReceive(store: Store) {
  const { t } = useTranslation('inventory')
  const { today } = store
  const { draft, latest, change, discard } = useStockDraft<ReceiveDraft>({
    store,
    screen: SCREEN,
    empty: EMPTY,
    read: (saved) => ({
      supplier: text(saved.supplier),
      invoice: text(saved.invoice),
      docDate: text(saved.docDate),
      lines: Array.isArray(saved.lines) ? (saved.lines as ReceiveLine[]) : [],
    }),
    hasContent: (d) => Boolean(d.supplier || d.invoice || d.lines.length > 0),
  })
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()
  /** Field that takes the cursor as soon as its row is there. */
  const focusRef = useRef<{ lineId: string; field: ReceiveField } | null>(null)

  const add = useCallback(
    (
      { product, units }: ProductWithUnits,
      unitId?: string,
      box?: ScannedBox,
    ): string | null => {
      const unit =
        units.find((u) => u.id === unitId) ??
        units.find((u) => u.size > 1) ??
        units[0]
      if (!unit) return null
      const batchNumber = box?.batchNumber?.trim().toUpperCase() ?? ''
      const expiryStr = formatExpiryMonthYear(box?.expiryDate)
      const { lines } = latest.current
      const same = box
        ? lines.findLast(
            (l) =>
              l.productId === product.id &&
              l.unitId === unit.id &&
              l.batchNumber.trim().toUpperCase() === batchNumber &&
              l.expiryStr.trim() === expiryStr,
          )
        : undefined
      const name = productName(product)
      if (same) {
        const next = digitsOf(same.qtyStr) + 1
        change({
          lines: lines.map((l) =>
            l === same ? { ...l, qtyStr: String(next) } : l,
          ),
        })
        appFeedback.showScan({
          kind: 'ok',
          title: t('scan.raised', { name, count: next }),
        })
        focusRef.current = { lineId: same.lineId, field: 'qtyStr' }
        return same.lineId
      }
      const lineId = crypto.randomUUID()
      change({
        lines: [
          ...lines,
          {
            lineId,
            productId: product.id,
            name,
            units,
            unitId: unit.id,
            qtyStr: '1',
            batchNumber,
            expiryStr,
            costStr: '',
            batchFromScan: Boolean(batchNumber),
            expiryFromScan: Boolean(expiryStr),
          },
        ],
      })
      focusRef.current = {
        lineId,
        field: box && !batchNumber ? 'batchNumber' : 'qtyStr',
      }
      if (box)
        appFeedback.showScan({ kind: 'ok', title: t('scan.added', { name }) })
      return lineId
    },
    [change, latest, t],
  )

  const update = (lineId: string, patch: Partial<ReceiveLine>) =>
    change({
      lines: latest.current.lines.map((l) =>
        l.lineId === lineId ? { ...l, ...patch } : l,
      ),
    })
  const remove = (lineId: string) =>
    change({ lines: latest.current.lines.filter((l) => l.lineId !== lineId) })

  const docDate = draft.docDate || today
  const futureDate = docDate > today

  const problems = (line: ReceiveLine) => {
    const parsed = parseExpiryMonthYear(line.expiryStr)
    const passed = parsed.ok && isExpiryPassed(parsed.isoDate, today)
    return {
      quantity: digitsOf(line.qtyStr) <= 0,
      batch: !line.batchNumber.trim(),
      expiry: !parsed.ok || passed,
      /** Said at once, not only after Save: such a box is not taken in. */
      passed,
      expiryIso: parsed.ok ? parsed.isoDate : '',
    }
  }
  const invalid = draft.lines.some((l) => {
    const p = problems(l)
    return p.quantity || p.batch || p.expiry
  })

  const save = (onSaved: () => void) => {
    setChecked(true)
    if (!store.clinicId || draft.lines.length === 0 || futureDate || invalid) {
      return
    }
    void runLocked(async () => {
      await recordStockReceiveOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        clearDraftScreen: SCREEN,
        payload: {
          document_id: crypto.randomUUID(),
          supplier: draft.supplier.trim() || null,
          supplier_invoice: draft.invoice.trim() || null,
          doc_date: docDate,
          note: null,
          lines: draft.lines.map((l) => {
            const unit = l.units.find((u) => u.id === l.unitId) ?? l.units[0]!
            const { expiryIso } = problems(l)
            const hasCost = l.costStr !== ''
            return {
              product_id: l.productId,
              batch_id: computeBatchId(
                store.clinicId,
                l.productId,
                l.batchNumber,
                expiryIso,
              ),
              movement_id: crypto.randomUUID(),
              batch_number: l.batchNumber.trim().toUpperCase(),
              expiry_date: expiryIso,
              quantity: packsToSmallest(digitsOf(l.qtyStr), unit.size),
              unit_cost: hasCost ? digitsOf(l.costStr) : null,
              cost_unit_name: hasCost ? unit.name : null,
              cost_unit_size: hasCost ? unit.size : null,
            }
          }),
        },
      })
      appFeedback.showToast({
        message: t('receive.savedToast', { count: draft.lines.length }),
      })
      onSaved()
    })
  }

  return {
    draft,
    docDate,
    futureDate,
    checked,
    invalid,
    submitting,
    focusRef,
    problems,
    change,
    discard,
    add,
    update,
    remove,
    save,
  }
}

export type Receive = ReturnType<typeof useReceive>
