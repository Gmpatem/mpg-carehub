import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsField,
  WsFieldBox,
  WsPlainSelect,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { findProductUnitByBarcodeForStock } from '@/db/stock'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import {
  CameraArea,
  CameraButton,
  useCamera,
} from '@/features/inventory/CameraArea'
import { packWithPieces, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { linkBarcodeOp } from '@/sync/productOps'

/** Adds a barcode to a unit of this product, scanned or typed. */
export function LinkBarcodePopup({
  store,
  product,
  units,
  onClose,
}: {
  store: Store
  product: ProductRecord
  units: readonly ProductUnitRecord[]
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const camera = useCamera()
  const [code, setCode] = useState('')
  const [unitId, setUnitId] = useState(units[units.length - 1]?.id ?? '')
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const change = (next: string) => {
    setCode(next)
    setError('')
  }

  const save = () => {
    const barcode = code.trim()
    if (!barcode) {
      setError(t('inventory:barcode.missing'))
      return
    }
    void runLocked(async () => {
      const taken = await findProductUnitByBarcodeForStock(
        store.hospitalCode,
        barcode,
      )
      if (taken) {
        setError(
          t('inventory:barcode.taken', { name: productName(taken.product) }),
        )
        return
      }
      await linkBarcodeOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        productId: product.id,
        unitId,
        barcode,
      })
      appFeedback.showToast({
        message: t('inventory:barcode.linkedToast', {
          name: productName(product),
        }),
      })
      onClose()
    })
  }

  return (
    <Popup
      open
      roomy
      size="batch"
      title={t('inventory:barcode.link')}
      subtitle={productName(product)}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      onScan={(event) => {
        if (!event.ok) {
          appFeedback.showScan({
            kind: 'bad',
            title: t('inventory:scan.notABarcode'),
          })
          return
        }
        change(event.code)
        camera.close()
      }}
      footerStart={
        <WsText size="item" tone="quiet">
          {t('inventory:barcode.linkHint')}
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
            onClick={save}
          >
            <SharedIcon name="check" />
            {t('inventory:barcode.link')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-2.5">
          <WsField
            flat
            autoFocus
            className="flex-1"
            label={t('inventory:barcode.barcode')}
            value={code}
            maxLength={80}
            error={error || undefined}
            onChange={change}
          />
          <div className="pt-6">
            <CameraButton camera={camera} />
          </div>
        </div>
        <CameraArea camera={camera} />
        <WsFieldBox flat label={t('inventory:barcode.whichUnit')}>
          <WsPlainSelect
            flat
            ariaLabel={t('inventory:barcode.whichUnit')}
            value={unitId}
            options={units.map((u) => ({
              value: u.id,
              label: packWithPieces(
                t,
                u,
                product.smallest_unit_name,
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
