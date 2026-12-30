import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CardFoot, WsCard, WsReadBox } from '@/components/shared/CardParts'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsEmptyState,
  WsField,
  WsFieldBox,
  WsPlainSelect,
  WsQuickChip,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { getLiveBatchCandidatesForProduct } from '@/db/stock'
import { useTakenByNames } from '@/db/stockDesk'
import {
  CameraArea,
  CameraButton,
  useCamera,
} from '@/features/inventory/CameraArea'
import { ProductSearch } from '@/features/inventory/ProductSearch'
import { SendOutRows } from '@/features/inventory/SendOutRows'
import { requestNumber } from '@/features/inventory/stockWords'
import { formatInteger } from '@/lib/format'
import type { Store } from '@/features/inventory/useStore'
import {
  SEND_TARGETS,
  useSendOut,
  type SendTarget,
} from '@/features/inventory/useSendOut'
import { useStockScan } from '@/features/inventory/useStockScan'
import { earlierBatch } from '@/rules/stockDesk'

/** Send stock to the pharmacy or a department, or back into the store. */
export function SendOutPopup({
  store,
  requestId,
  productId,
  onClose,
}: {
  store: Store
  requestId?: string
  productId?: string
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const sendOut = useSendOut({ store, requestId, productId })
  const { draft, rows, source, toDepartment } = sendOut
  const { target } = draft
  const camera = useCamera()
  const [askShort, setAskShort] = useState(false)
  const takenByNames = useTakenByNames(
    store.hospitalCode,
    store.clinicId,
    toDepartment ? target : null,
  )

  const onScan = useStockScan({
    store,
    refuseExpired: true,
    onFound: (hit, box) => {
      const rowId = sendOut.add(hit, hit.unit.id, true)
      if (!rowId) return
      camera.show({ rowId })
      if (!box.batchNumber || !camera.isOpen()) return
      void getLiveBatchCandidatesForProduct(
        store.hospitalCode,
        hit.product.id,
        source,
      ).then((batches) => {
        const batch = earlierBatch(batches, box.batchNumber, store.today)
        if (batch) {
          camera.show({
            rowId,
            warning: t('inventory:camera.earlierExpiryWarn', { batch }),
          })
        }
      })
    },
    onRefused: (message) => camera.show({ message, tone: 'bad' }),
  })

  const problem = !sendOut.checked
    ? null
    : !target
      ? t('inventory:sendOut.chooseFirst')
      : sendOut.takenByMissing || sendOut.quantityMissing
        ? t('inventory:completeRed')
        : null

  const confirm = () => {
    sendOut.check()
    if (!sendOut.complete) return
    if (sendOut.short.length > 0) setAskShort(true)
    else sendOut.save(onClose)
  }

  if (askShort) {
    return (
      <CountIsLowerDialog
        open
        onOpenChange={setAskShort}
        title={t('inventory:countLower.title')}
        lines={sendOut.short.map((r) =>
          t(
            r.stock?.noneInDate
              ? 'inventory:countLower.noneInDate'
              : 'inventory:countLower.line',
            {
              name: r.name,
              available: formatInteger(
                r.stock?.availableInDate ?? 0,
                store.lang,
              ),
              typed: formatInteger(r.quantity, store.lang),
            },
          ),
        )}
        body={t('inventory:countLower.body')}
        goBackLabel={t('inventory:countLower.goBack')}
        continueLabel={t('inventory:countLower.continue')}
        onContinue={() => sendOut.save(onClose)}
      />
    )
  }

  const destination = (
    <WsFieldBox
      flat
      label={t('inventory:sendOut.destination')}
      error={
        sendOut.checked && !target
          ? t('inventory:sendOut.chooseFirst')
          : undefined
      }
    >
      <WsPlainSelect
        flat
        ariaLabel={t('inventory:sendOut.destination')}
        placeholder={t('inventory:choose')}
        invalid={sendOut.checked && !target}
        value={target}
        options={(requestId ? (['pharmacy'] as const) : SEND_TARGETS).map(
          (value) => ({ value, label: t(`inventory:places.${value}`) }),
        )}
        onChange={(next) => sendOut.change({ target: next as SendTarget })}
      />
    </WsFieldBox>
  )

  return (
    <Popup
      open
      roomy
      size={toDepartment ? 'receive' : target === 'to_store' ? 'stock' : 'send'}
      title={t(
        target === 'to_store'
          ? 'inventory:sendOut.returnTitle'
          : 'inventory:sendOut.title',
      )}
      subtitle={
        requestId
          ? t('inventory:sendOut.forRequest', {
              number: requestNumber(requestId),
            })
          : undefined
      }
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
            {target === 'to_store'
              ? `${t('inventory:sendOut.fromPharmacy')} · ${t('inventory:products', { count: rows.length })}`
              : `${t('inventory:products', { count: rows.length })} · ${t('inventory:sendOut.fromStore')}`}
          </WsText>
        )
      }
      footer={
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => {
              sendOut.discard()
              onClose()
            }}
          >
            {t('inventory:cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={sendOut.submitting}
            disabled={rows.length === 0}
            onClick={confirm}
          >
            <SharedIcon name={target === 'to_store' ? 'check' : 'upload'} />
            {t(
              target === 'pharmacy'
                ? 'inventory:sendOut.toPharmacy'
                : target === 'to_store'
                  ? 'inventory:sendOut.confirmReturn'
                  : 'inventory:sendOut.confirm',
            )}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {toDepartment || target === 'to_store' ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {destination}
            {toDepartment ? (
              <div className="flex flex-col gap-2">
                <WsField
                  flat
                  label={t('inventory:sendOut.takenBy')}
                  value={draft.takenBy}
                  maxLength={80}
                  error={
                    sendOut.checked && sendOut.takenByMissing
                      ? t('inventory:sendOut.takenByMissing')
                      : undefined
                  }
                  onChange={(takenBy) => sendOut.change({ takenBy })}
                />
                {!draft.takenBy && takenByNames.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {takenByNames.map((name) => (
                      <WsQuickChip
                        key={name}
                        label={name}
                        onClick={() => sendOut.change({ takenBy: name })}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <WsFieldBox flat label={t('inventory:sendOut.source')}>
                <WsReadBox>{t('inventory:places.pharmacy')}</WsReadBox>
              </WsFieldBox>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {destination}
            {requestId ? (
              <WsFieldBox flat label={t('inventory:requests.request')}>
                <WsReadBox>
                  {`${requestNumber(requestId)} · ${t('inventory:places.pharmacy')}`}
                </WsReadBox>
              </WsFieldBox>
            ) : null}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <ProductSearch
            store={store}
            autoFocus={!productId}
            label={t('inventory:search.add')}
            placeholder={
              requestId
                ? t('inventory:search.another')
                : t('inventory:search.placeholder')
            }
            onPick={(option) => sendOut.add(option)}
          />
          <CameraButton camera={camera} />
        </div>
        <CameraArea camera={camera}>
          {(rowId) => (
            <SendOutRows
              store={store}
              sendOut={sendOut}
              rows={rows.filter((r) => r.lineId === rowId)}
            />
          )}
        </CameraArea>
        {camera.sight && 'rowId' in camera.sight ? null : (
          <WsCard label={t('inventory:sendOut.title')}>
            {rows.length === 0 ? (
              <WsEmptyState
                icon="package"
                title={t('inventory:sendOut.emptyTitle')}
                body={t('inventory:sendOut.emptyBody')}
              />
            ) : (
              <SendOutRows store={store} sendOut={sendOut} rows={rows} />
            )}
            {target === 'pharmacy' && rows.length > 0 ? (
              <CardFoot>{t('inventory:sendOut.oldestFirst')}</CardFoot>
            ) : null}
          </WsCard>
        )}
        <WsField
          flat
          label={t('inventory:noteOptional')}
          value={draft.note}
          maxLength={240}
          onChange={(note) => sendOut.change({ note })}
        />
        {target === 'pharmacy' ? (
          <WsNoteBar tone="main" icon="package" plain>
            {t('inventory:sendOut.pharmacyConfirms')}
          </WsNoteBar>
        ) : toDepartment ? (
          <WsNoteBar tone="main" icon="package" plain>
            {t('inventory:sendOut.departmentHint')}
          </WsNoteBar>
        ) : null}
      </div>
    </Popup>
  )
}
