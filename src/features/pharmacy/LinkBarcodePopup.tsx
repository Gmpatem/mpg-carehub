import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { UnknownBarcodeDialog } from '@/components/shared/UnknownBarcodeDialog'
import { useProductCatalogSearch } from '@/db/stock'
import { packLabel, productLabel } from '@/features/pharmacy/drugDrafts'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { linkBarcodeOp } from '@/sync/productOps'

/** Asks which product an unknown barcode belongs to and remembers it. */
export function LinkBarcodePopup({
  hospitalCode,
  clinicId,
  staffId,
  deviceId,
  barcode,
  onClose,
  onLinked,
}: {
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  barcode: string
  onClose: () => void
  onLinked?: (barcode: string) => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const [search, setSearch] = useState('')
  const { items } = useProductCatalogSearch(hospitalCode, search, { limit: 10 })
  const { submitting, runLocked } = useSubmitLock()

  return (
    <UnknownBarcodeDialog
      open
      barcode={barcode}
      title={t('pharmacy:unknownBarcode.title')}
      barcodeLabel={t('pharmacy:unknownBarcode.barcodeLabel')}
      productLabel={t('pharmacy:unknownBarcode.productLabel')}
      productPlaceholder={t('pharmacy:unknownBarcode.productPlaceholder')}
      packLabel={t('pharmacy:unknownBarcode.packLabel')}
      cancelLabel={t('common:actions.cancel')}
      confirmLabel={t('pharmacy:unknownBarcode.confirm')}
      emptyText={t('pharmacy:addDrugs.noMatch')}
      searchQuery={search}
      onSearchChange={setSearch}
      products={items.map((option) => ({
        id: option.product.id,
        name: productLabel(option.product),
        meta: option.product.category,
        units: option.units.map((u) => ({ id: u.id, label: packLabel(u) })),
      }))}
      submitting={submitting}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onConfirm={(productId, unitId) =>
        void runLocked(async () => {
          await linkBarcodeOp({
            hospitalCode,
            clinicId,
            staffId,
            deviceId,
            productId,
            unitId,
            barcode,
          })
          onClose()
          appFeedback.showToast({
            message: t('pharmacy:unknownBarcode.linkedToast', {
              code: barcode,
            }),
          })
          onLinked?.(barcode)
        })
      }
    />
  )
}
