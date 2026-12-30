import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import {
  readProductWithUnits,
  readRequestToSend,
  useBatchesAt,
  type ProductWithUnits,
} from '@/db/stockDesk'
import type { ProductUnitRecord } from '@/db/types'
import { digitsOf, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useStockDraft } from '@/features/inventory/useStockDraft'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { allocateRows, type DispenseRowStock } from '@/rules/dispense'
import {
  computeNotKnownBatchId,
  packsToSmallest,
  type StockDepartment,
} from '@/rules/stock'
import { totalOf } from '@/rules/stockDesk'
import { recordStockGiveOp, recordStockTransferOp } from '@/sync/stockApply'

export const SEND_TARGETS = [
  'pharmacy',
  'ward',
  'laboratory',
  'theatre',
  'emergency',
  'other',
  'to_store',
] as const
export type SendTarget = (typeof SEND_TARGETS)[number]

export interface SendLine {
  lineId: string
  productId: string
  name: string
  units: ProductUnitRecord[]
  unitId: string
  qtyStr: string
  /** Smallest units that the pharmacy asked for. */
  requested?: number
}

interface SendDraft {
  target: SendTarget | ''
  takenBy: string
  note: string
  lines: SendLine[]
}

const EMPTY: SendDraft = { target: '', takenBy: '', note: '', lines: [] }
const text = (value: unknown) => (typeof value === 'string' ? value : '')

function readDraft(saved: Record<string, unknown>): SendDraft {
  const target = SEND_TARGETS.find((s) => s === saved.target) ?? ''
  const lines = Array.isArray(saved.lines)
    ? (saved.lines as (SendLine & { quantity?: number })[])
    : []
  return {
    target,
    takenBy: text(saved.takenBy),
    note: text(saved.note),
    // An older version kept the quantity as a number.
    lines: lines.map(({ quantity, ...line }) => ({
      ...line,
      qtyStr: line.qtyStr ?? String(quantity ?? 1),
    })),
  }
}

export interface SendRow extends SendLine {
  /** Smallest units to send. */
  quantity: number
  /** What lies there now, in smallest units. */
  available: number
  stock: DispenseRowStock | undefined
}

/** One send-out while it is put together: from the store, or back into it. */
export function useSendOut({
  store,
  requestId,
  productId,
}: {
  store: Store
  requestId?: string
  productId?: string
}) {
  const { t } = useTranslation('inventory')
  const { hospitalCode, clinicId } = store
  // Each request keeps its own draft, beside a send-out without a request.
  const screen = requestId ? `stock.send_out:${requestId}` : 'stock.send_out'
  const { draft, latest, loaded, fill, change, discard } =
    useStockDraft<SendDraft>({
      store,
      screen,
      empty: EMPTY,
      read: readDraft,
      hasContent: (d) => d.lines.length > 0,
    })
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()
  const focusRef = useRef<string | null>(null)

  const filled = useRef(false)
  useEffect(() => {
    if (!loaded || filled.current) return
    filled.current = true
    const line = (found: ProductWithUnits): SendLine => ({
      lineId: crypto.randomUUID(),
      productId: found.product.id,
      name: productName(found.product),
      units: found.units,
      unitId: '',
      qtyStr: '1',
    })
    if (requestId && latest.current.lines.length === 0) {
      void readRequestToSend(hospitalCode, requestId).then((found) => {
        if (!found) return
        fill({
          ...EMPTY,
          target: 'pharmacy',
          note: found.request.note ?? '',
          lines: found.lines.flatMap((l) =>
            l.units[0]
              ? [
                  {
                    ...line(l),
                    unitId: l.units[0].id,
                    qtyStr: String(l.quantity),
                    requested: l.quantity,
                  },
                ]
              : [],
          ),
        })
      })
    } else if (
      productId &&
      !latest.current.lines.some((l) => l.productId === productId)
    ) {
      void readProductWithUnits(hospitalCode, productId).then((found) => {
        const unit = found?.units.find((u) => u.size > 1) ?? found?.units[0]
        if (!found || !unit) return
        const added = { ...line(found), unitId: unit.id }
        focusRef.current = added.lineId
        fill({ ...latest.current, lines: [...latest.current.lines, added] })
      })
    }
  }, [loaded, requestId, productId, hospitalCode, fill, latest])

  const { target, lines } = draft
  const source = target === 'to_store' ? 'pharmacy' : 'store'
  const toDepartment =
    target !== '' && target !== 'pharmacy' && target !== 'to_store'
  const batches = useBatchesAt(
    hospitalCode,
    lines.map((l) => l.productId),
    source,
  )

  const rows = useMemo<SendRow[]>(() => {
    const sized = lines.map((l) => ({
      ...l,
      quantity: packsToSmallest(
        digitsOf(l.qtyStr),
        l.units.find((u) => u.id === l.unitId)?.size ?? 1,
      ),
    }))
    const stock = batches
      ? allocateRows({
          rows: sized.map((l) => ({
            id: l.lineId,
            productId: l.productId,
            left: l.quantity,
            giveNow: l.quantity,
          })),
          batchesByProduct: batches,
          pickedBatches: {},
          todayIso: store.today,
          expiryWarningDays: store.expiryWarningDays,
          notKnownBatchId: (id) => computeNotKnownBatchId(clinicId, id),
        })
      : null
    return sized.map((l) => ({
      ...l,
      available: totalOf(batches?.get(l.productId) ?? []),
      stock: stock?.get(l.lineId),
    }))
  }, [lines, batches, clinicId, store.today, store.expiryWarningDays])

  const add = useCallback(
    (
      { product, units }: ProductWithUnits,
      unitId?: string,
      scanned = false,
    ): string | null => {
      const unit =
        units.find((u) => u.id === unitId) ??
        units.find((u) => u.size > 1) ??
        units[0]
      if (!unit) return null
      const now = latest.current.lines
      const name = productName(product)
      const same = scanned
        ? now.findLast(
            (l) => l.productId === product.id && l.unitId === unit.id,
          )
        : undefined
      if (same) {
        const count = digitsOf(same.qtyStr) + 1
        change({
          lines: now.map((l) =>
            l === same ? { ...l, qtyStr: String(count) } : l,
          ),
        })
        appFeedback.showScan({
          kind: 'ok',
          title: t('scan.raised', { name, count }),
        })
        focusRef.current = same.lineId
        return same.lineId
      }
      const lineId = crypto.randomUUID()
      focusRef.current = lineId
      change({
        lines: [
          ...now,
          {
            lineId,
            productId: product.id,
            name,
            units,
            unitId: unit.id,
            qtyStr: '1',
          },
        ],
      })
      if (scanned) {
        appFeedback.showScan({ kind: 'ok', title: t('scan.added', { name }) })
      }
      return lineId
    },
    [change, latest, t],
  )

  const update = (lineId: string, patch: Partial<SendLine>) =>
    change({
      lines: latest.current.lines.map((l) =>
        l.lineId === lineId ? { ...l, ...patch } : l,
      ),
    })
  const remove = (lineId: string) =>
    change({ lines: latest.current.lines.filter((l) => l.lineId !== lineId) })

  const quantityMissing = rows.some((r) => r.quantity <= 0)
  const takenByMissing = toDepartment && !draft.takenBy.trim()
  const complete =
    target !== '' &&
    rows.length > 0 &&
    batches !== undefined &&
    !quantityMissing &&
    !takenByMissing
  const short = rows.filter((r) => (r.stock?.shortfall ?? 0) > 0)

  const save = (onSaved: () => void) => {
    if (!complete || !clinicId) return
    void runLocked(async () => {
      const common = {
        hospitalCode,
        clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        clearDraftScreen: screen,
      }
      const base = {
        document_id: crypto.randomUUID(),
        doc_date: store.today,
        note: draft.note.trim() || null,
      }
      const parts = rows.flatMap((r) =>
        (r.stock?.allocations ?? [])
          .filter((a) => a.quantity > 0)
          .map((a) => ({
            product_id: r.productId,
            batch_id: a.batch_id,
            quantity: a.quantity,
            is_not_known: a.is_not_known,
          })),
      )
      const count = rows.length
      if (target === 'pharmacy' || target === 'to_store') {
        await recordStockTransferOp({
          ...common,
          payload: {
            ...base,
            direction: target === 'to_store' ? 'to_store' : 'to_pharmacy',
            request_id: target === 'pharmacy' ? (requestId ?? null) : null,
            lines: parts.map((p) => ({
              ...p,
              out_movement_id: crypto.randomUUID(),
              in_movement_id: crypto.randomUUID(),
            })),
          },
        })
        appFeedback.showToast({
          message: t(
            target === 'to_store'
              ? 'sendOut.returnedToast'
              : 'sendOut.sentToast',
            { count },
          ),
        })
      } else {
        await recordStockGiveOp({
          ...common,
          payload: {
            ...base,
            department: target as StockDepartment,
            taken_by: draft.takenBy.trim(),
            lines: parts.map((p) => ({
              ...p,
              movement_id: crypto.randomUUID(),
            })),
          },
        })
        appFeedback.showToast({
          message: t('sendOut.givenToast', {
            count,
            place: t(`places.${target}`),
          }),
        })
      }
      onSaved()
    })
  }

  return {
    draft,
    rows,
    source,
    toDepartment,
    checked,
    check: () => setChecked(true),
    complete,
    quantityMissing,
    takenByMissing,
    short,
    submitting,
    focusRef,
    change,
    discard,
    add,
    update,
    remove,
    save,
  } as const
}

export type SendOut = ReturnType<typeof useSendOut>
