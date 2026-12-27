import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WsReadBox } from '@/components/shared/CardParts'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsFieldBox,
  WsPlainSelect,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { ProductWithUnits } from '@/db/stockDesk'
import { ProductSearch } from '@/features/inventory/ProductSearch'
import { packWithPieces, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { linkBarcodeOp } from '@/sync/productOps'

/** Asks once which product a barcode belongs to; later scans know it. */
export function UnknownBarcodePopup({
  store,
  barcode,
  onNewProduct,
  onLinked,
  onClose,
}: {
  store: Store
  barcode: string
  onNewProduct: () => void
  onLinked: (product: ProductWithUnits, unitId: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const [found, setFound] = useState<ProductWithUnits[]>([])
  const [productId, setProductId] = useState('')
  const [unitId, setUnitId] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const chosen = found.find((f) => f.product.id === productId)

  const choose = (next: ProductWithUnits) => {
    setProductId(next.product.id)
    // A barcode is printed on the box far more often than on one tablet.
    setUnitId(next.units[next.units.length - 1]?.id ?? '')
  }

  const link = () => {
    if (!chosen || !unitId) return
    void runLocked(async () => {
      await linkBarcodeOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        productId,
        unitId,
        barcode,
      })
      appFeedback.showToast({
        message: t('inventory:barcode.linkedToast', {
          name: productName(chosen.product),
        }),
      })
      onLinked(chosen, unitId)
    })
  }

  return (
    <Popup
      open
      roomy
      size="link"
      title={t('inventory:barcode.unknownTitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <WsText size="item" tone="quiet">
          {t('inventory:barcode.returnHint')}
        </WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={submitting}
            disabled={!chosen || !unitId}
            onClick={link}
          >
            <SharedIcon name="check" />
            {t('inventory:barcode.linkAndAdd')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WsNoteBar tone="warn" icon="alert-triangle" plain>
          {t('inventory:barcode.notLinked')}
        </WsNoteBar>
        <WsFieldBox flat label={t('inventory:barcode.scanned')}>
          <WsReadBox>{barcode}</WsReadBox>
        </WsFieldBox>
        <div className="flex flex-wrap items-center gap-2.5">
          <ProductSearch
            store={store}
            autoFocus
            label={t('inventory:barcode.findProduct')}
            placeholder={t('inventory:barcode.findProduct')}
            onPick={(option) => {
              setFound((list) => [
                option,
                ...list.filter((f) => f.product.id !== option.product.id),
              ])
              choose(option)
            }}
          />
          <Button type="button" variant="other" onClick={onNewProduct}>
            <SharedIcon name="plus" />
            {t('inventory:newProduct.title')}
          </Button>
        </div>
        <WsFieldBox flat label={t('inventory:columns.product')}>
          <WsPlainSelect
            flat
            ariaLabel={t('inventory:columns.product')}
            placeholder={t('inventory:barcode.searchFirst')}
            value={productId}
            options={found.map((f) => ({
              value: f.product.id,
              label: productName(f.product),
            }))}
            onChange={(id) => {
              const next = found.find((f) => f.product.id === id)
              if (next) choose(next)
            }}
          />
        </WsFieldBox>
        <WsFieldBox flat label={t('inventory:barcode.whichUnit')}>
          <WsPlainSelect
            flat
            ariaLabel={t('inventory:barcode.whichUnit')}
            placeholder={t('inventory:barcode.searchFirst')}
            value={unitId}
            options={(chosen?.units ?? []).map((u) => ({
              value: u.id,
              label: packWithPieces(
                t,
                u,
                chosen!.product.smallest_unit_name,
                store.lang,
              ),
            }))}
            onChange={setUnitId}
          />
        </WsFieldBox>
      </div>
    </Popup>
  )
}
