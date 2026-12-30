import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { findProductUnitByBarcodeForStock } from '@/db/stock'
import type { Store } from '@/features/inventory/useStore'
import type { ScanEvent } from '@/lib/scanner'
import { isExpiryPassed } from '@/rules/stock'

export type ScanHit = NonNullable<
  Awaited<ReturnType<typeof findProductUnitByBarcodeForStock>>
>

export interface ScannedBox {
  code: string
  batchNumber: string | null
  expiryDate: string | null
}

/** Reads a barcode from the scanner or the camera and looks the product up. */
export function useStockScan({
  store,
  refuseExpired = false,
  onFound,
  onUnknown,
  unknownShown = false,
  onRefused,
}: {
  store: Store
  /** An expired box is neither received nor sent out. */
  refuseExpired?: boolean
  onFound: (hit: ScanHit, box: ScannedBox) => void
  onUnknown?: (box: ScannedBox) => void
  /** `onUnknown` opens a pop-up that says it, so no second message is needed. */
  unknownShown?: boolean
  onRefused?: (message: string) => void
}) {
  const { t } = useTranslation('inventory')
  const { hospitalCode, today } = store
  const latest = useRef({ onFound, onUnknown, onRefused })
  useEffect(() => {
    latest.current = { onFound, onUnknown, onRefused }
  })

  return useCallback(
    (event: ScanEvent) => {
      if (!event.ok) {
        appFeedback.showScan({ kind: 'bad', title: t('scan.notABarcode') })
        return
      }
      const box: ScannedBox = {
        code: event.code,
        batchNumber: event.batchNumber ?? null,
        expiryDate: event.expiryDate ?? null,
      }
      void findProductUnitByBarcodeForStock(hospitalCode, box.code).then(
        (hit) => {
          if (!hit) {
            if (unknownShown) appFeedback.clearScan()
            else {
              appFeedback.showScan({
                kind: 'bad',
                title: t('scan.unknown', { code: box.code }),
              })
            }
            latest.current.onUnknown?.(box)
            return
          }
          if (refuseExpired && isExpiryPassed(box.expiryDate, today)) {
            const message = t('camera.expiredRefused')
            appFeedback.showScan({ kind: 'bad', title: message })
            latest.current.onRefused?.(message)
            return
          }
          latest.current.onFound(hit, box)
        },
      )
    },
    [hospitalCode, today, refuseExpired, unknownShown, t],
  )
}
