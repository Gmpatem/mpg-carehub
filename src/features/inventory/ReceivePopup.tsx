import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CardFoot, WsCard } from '@/components/shared/CardParts'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsEmptyState,
  WsField,
  WsFieldBox,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsDateButton, WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { useDuplicateDelivery } from '@/db/stockDesk'
import {
  CameraArea,
  CameraButton,
  useCamera,
} from '@/features/inventory/CameraArea'
import { NewProductPopup } from '@/features/inventory/NewProductPopup'
import { ProductSearch } from '@/features/inventory/ProductSearch'
import { ReceiveRows } from '@/features/inventory/ReceiveRows'
import { productName } from '@/features/inventory/stockWords'
import { UnknownBarcodePopup } from '@/features/inventory/UnknownBarcodePopup'
import type { Store } from '@/features/inventory/useStore'
import { useReceive } from '@/features/inventory/useReceive'
import {
  useStockScan,
  type ScannedBox,
} from '@/features/inventory/useStockScan'
import { formatDayMonthYear } from '@/lib/format'

/** Receive stock: one delivery with its batches, into the store. */
export function ReceivePopup({
  store,
  onClose,
}: {
  store: Store
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const receive = useReceive(store)
  const { draft } = receive
  const camera = useCamera()
  const [unknown, setUnknown] = useState<ScannedBox | null>(null)
  const [adding, setAdding] = useState(false)
  const [typedName, setTypedName] = useState('')
  const duplicate = useDuplicateDelivery(
    store.hospitalCode,
    draft.supplier,
    draft.invoice,
  )
  const dateWords = (iso: string) =>
    formatDayMonthYear(`${iso}T12:00:00Z`, store.lang, 'UTC')

  const onScan = useStockScan({
    store,
    refuseExpired: true,
    onFound: (hit, box) => {
      const rowId = receive.add(hit, hit.unit.id, box)
      if (rowId) camera.show({ rowId })
    },
    onUnknown: setUnknown,
    unknownShown: true,
    onRefused: (message) => camera.show({ message, tone: 'bad' }),
  })

  const problem = !receive.checked
    ? null
    : receive.futureDate
      ? t('inventory:receive.futureDate')
      : receive.invalid
        ? t('inventory:completeRed')
        : null

  if (adding) {
    return (
      <NewProductPopup
        store={store}
        initialName={unknown ? '' : typedName.trim()}
        barcode={unknown?.code ?? null}
        onBack={() => setAdding(false)}
        onUse={(product, units, created) => {
          receive.add({ product, units }, undefined, unknown ?? undefined)
          if (created) {
            appFeedback.showToast({
              message: t('inventory:newProduct.addedToast', {
                name: productName(product),
              }),
            })
          }
          setUnknown(null)
          setAdding(false)
          setTypedName('')
        }}
      />
    )
  }
  if (unknown) {
    return (
      <UnknownBarcodePopup
        key={unknown.code}
        store={store}
        barcode={unknown.code}
        onNewProduct={() => setAdding(true)}
        onLinked={(product, unitId) => {
          const rowId = receive.add(product, unitId, unknown)
          if (rowId) camera.show({ rowId })
          setUnknown(null)
        }}
        onClose={() => setUnknown(null)}
      />
    )
  }

  return (
    <Popup
      open
      roomy
      size="receive"
      title={t('inventory:receive.title')}
      subtitle={t('inventory:receive.subtitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      onScan={onScan}
      footerStart={
        problem ? (
          <span role="alert">
            <WsText size="item" weight="semibold" tone="bad">
              {problem}
            </WsText>
          </span>
        ) : (
          <WsText size="item" tone="quiet">
            {t('inventory:drafts.savedHere')}
          </WsText>
        )
      }
      footer={
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => {
              receive.discard()
              onClose()
            }}
          >
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={receive.submitting}
            disabled={draft.lines.length === 0}
            onClick={() => receive.save(onClose)}
          >
            <SharedIcon name="check" />
            {t('inventory:receive.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <WsField
            flat
            autoFocus={draft.lines.length === 0}
            label={t('inventory:receive.supplier')}
            value={draft.supplier}
            maxLength={120}
            onChange={(supplier) => receive.change({ supplier })}
          />
          <WsField
            flat
            label={t('inventory:receive.invoice')}
            value={draft.invoice}
            maxLength={80}
            onChange={(invoice) => receive.change({ invoice })}
          />
          <WsFieldBox
            flat
            label={t('inventory:receive.date')}
            error={
              receive.futureDate ? t('inventory:receive.futureDate') : undefined
            }
          >
            <WsDateButton
              field
              ariaLabel={t('inventory:receive.date')}
              value={receive.docDate}
              text={dateWords(receive.docDate)}
              max={store.today}
              onChange={(docDate) => receive.change({ docDate })}
            />
          </WsFieldBox>
        </div>
        {duplicate ? (
          <WsNoteBar tone="warn" icon="alert-triangle" live>
            {t('inventory:receive.duplicate', {
              invoice: draft.invoice.trim(),
              date: dateWords(duplicate),
            })}
          </WsNoteBar>
        ) : null}
        <div className="flex flex-wrap items-center gap-2.5">
          <ProductSearch
            store={store}
            autoFocus={draft.lines.length > 0}
            label={t('inventory:search.add')}
            placeholder={t('inventory:search.placeholder')}
            onQuery={setTypedName}
            onPick={(option) => receive.add(option)}
          />
          <CameraButton camera={camera} />
          <Button
            type="button"
            variant="other"
            className="sm:ml-auto"
            onClick={() => setAdding(true)}
          >
            <SharedIcon name="plus" />
            {t('inventory:newProduct.title')}
          </Button>
        </div>
        <CameraArea camera={camera}>
          {(rowId) => (
            <ReceiveRows
              store={store}
              receive={receive}
              lines={draft.lines.filter((l) => l.lineId === rowId)}
            />
          )}
        </CameraArea>
        {camera.sight && 'rowId' in camera.sight ? null : (
          <WsCard label={t('inventory:receive.title')}>
            {draft.lines.length === 0 ? (
              <WsEmptyState
                icon="package"
                title={t('inventory:receive.emptyTitle')}
                body={t('inventory:receive.emptyBody')}
              />
            ) : (
              <ReceiveRows
                store={store}
                receive={receive}
                lines={draft.lines}
              />
            )}
            <CardFoot
              end={
                <WsText size="item" tone="quiet">
                  {t('inventory:receive.costOptional')}
                </WsText>
              }
            >
              {t('inventory:receive.lines', { count: draft.lines.length })}
            </CardFoot>
          </WsCard>
        )}
        <WsNoteBar tone="main" icon="package" plain>
          {t('inventory:receive.converted')}
        </WsNoteBar>
      </div>
    </Popup>
  )
}
