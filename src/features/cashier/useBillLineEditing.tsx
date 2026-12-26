import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import type { CatalogBillItemOption } from '@/db/cashier'
import { readPharmacyStock } from '@/db/stock'
import { InsufficientStockPopup } from '@/features/cashier/InsufficientStockPopup'
import {
  addToBillDraft,
  billDraftSmallestCount,
  setBillDraftQuantity,
  setBillDraftUnit,
  type BillDraftLine,
} from '@/rules/billDraft'

type Change = (lines: readonly BillDraftLine[]) => BillDraftLine[]

/**
 * Adding, counting and removing the unsaved rows of a bill, the same way on
 * the bill itself, in New bill and in Emergency. Asks once for each drug when
 * more is wanted than the pharmacy holds.
 */
export function useBillLineEditing({
  hospitalCode,
  lines,
  allowUnpriced,
  onChange,
}: {
  hospitalCode: string
  lines: readonly BillDraftLine[]
  /** Emergencies and admitted patients get care before the price is known. */
  allowUnpriced: boolean
  onChange: (change: Change) => void
}) {
  const { t } = useTranslation('cashier')
  const agreedRef = useRef(new Set<string>())
  const [question, setQuestion] = useState<{
    productId: string
    name: string
    unit: string
    requested: number
    available: number
    change: Change
  } | null>(null)

  // The stock is read before a drug is added. Whoever saves in that moment
  // waits for the answer, or the drug would be left off the bill.
  const checkingRef = useRef(0)
  const [checked, setChecked] = useState(0)
  const waitingRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    const save = waitingRef.current
    if (!save || checkingRef.current > 0) return
    waitingRef.current = null
    // A question on the screen is answered first.
    if (!question) queueMicrotask(save)
  }, [checked, question])

  const apply = async (change: Change, productId: string | null) => {
    if (!productId || agreedRef.current.has(productId)) {
      onChange(change)
      return
    }
    const next = change(lines)
    const line = next.find((l) => l.product_id === productId)
    const requested = billDraftSmallestCount(next, productId)
    checkingRef.current += 1
    let available: number
    try {
      available = await readPharmacyStock(hospitalCode, productId)
    } finally {
      checkingRef.current -= 1
      setChecked((n) => n + 1)
    }
    if (!line || requested <= available) {
      onChange(change)
      return
    }
    setQuestion({
      productId,
      name: line.name,
      unit:
        line.units?.find((u) => u.size === 1)?.name ??
        (line.unit_size === 1 ? line.unit_name : ''),
      requested,
      available,
      change,
    })
  }

  return {
    /** True when the save has to wait; it then runs by itself. */
    waitForStock: (save: () => void): boolean => {
      if (checkingRef.current === 0) return false
      waitingRef.current = save
      return true
    },
    add: (
      opt: CatalogBillItemOption & { givenAt?: string | null },
      /** A scanned box is in the hand: no question about the stock. */
      inHand = false,
    ): boolean => {
      if (opt.price === null && !allowUnpriced) {
        appFeedback.showToast({
          tone: 'warn',
          message: t('cashier:bill.cannotAddUnpriced'),
        })
        return false
      }
      const newId = crypto.randomUUID()
      void apply(
        (prev) => addToBillDraft(prev, opt, newId),
        inHand ? null : opt.productId,
      )
      return true
    },
    setQuantity: (lineId: string, quantity: number) => {
      const line = lines.find((l) => l.id === lineId)
      if (!line || quantity === line.quantity) return
      void apply(
        (prev) => setBillDraftQuantity(prev, lineId, quantity),
        quantity > line.quantity ? line.product_id : null,
      )
    },
    setUnit: (lineId: string, unitId: string) => {
      const line = lines.find((l) => l.id === lineId)
      if (!line) return
      void apply(
        (prev) => setBillDraftUnit(prev, lineId, unitId),
        line.product_id,
      )
    },
    remove: (lineId: string) => {
      const at = lines.findIndex((l) => l.id === lineId)
      const line = lines[at]
      if (!line) return
      onChange((prev) => prev.filter((l) => l.id !== lineId))
      appFeedback.showToast({
        message: t('cashier:bill.undoRemoved', { name: line.name }),
        undoLabel: t('cashier:bill.undo'),
        onUndo: () =>
          onChange((prev) =>
            prev.some((l) => l.id === lineId)
              ? [...prev]
              : [...prev.slice(0, at), line, ...prev.slice(at)],
          ),
      })
    },
    stockQuestion: (
      <InsufficientStockPopup
        question={question}
        onClose={() => setQuestion(null)}
        onAddAnyway={() => {
          if (!question) return
          agreedRef.current.add(question.productId)
          onChange(question.change)
          setQuestion(null)
        }}
      />
    ),
  }
}
