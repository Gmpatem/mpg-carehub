import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WsReadBox } from '@/components/shared/CardParts'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import {
  WsField,
  WsFieldBox,
  WsPlainSelect,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { ProductBatchRow } from '@/db/stock'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import {
  batchWords,
  countWords,
  digitsOf,
  productName,
  unitWords,
} from '@/features/inventory/stockWords'
import { formatInteger } from '@/lib/format'
import type { Store } from '@/features/inventory/useStore'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  packsToSmallest,
  type StockLocation,
  type StockRemovalReason,
} from '@/rules/stock'
import { recordStockRemoveOp } from '@/sync/stockApply'

const REASONS: readonly StockRemovalReason[] = [
  'expired',
  'damaged',
  'lost',
  'sent_back_to_supplier',
  'other',
]

/** Takes stock out for a reason that is not a sale, such as broken bottles. */
export function RemoveStockPopup({
  store,
  product,
  units,
  batches,
  firstBatchId,
  onClose,
}: {
  store: Store
  product: ProductRecord
  units: readonly ProductUnitRecord[]
  batches: readonly ProductBatchRow[]
  firstBatchId: string
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { lang } = store
  const known = batches.filter((b) => !b.batch.is_not_known)
  const [batchId, setBatchId] = useState(firstBatchId)
  const row = known.find((b) => b.batch.id === batchId)
  const [location, setLocation] = useState<StockLocation>(
    row && row.storeQty <= 0 && row.pharmacyQty > 0 ? 'pharmacy' : 'store',
  )
  const [unitId, setUnitId] = useState(units[0]?.id ?? '')
  const [quantity, setQuantity] = useState('')
  const [reason, setReason] = useState<StockRemovalReason | ''>('')
  const [note, setNote] = useState('')
  const [checked, setChecked] = useState(false)
  const [askShort, setAskShort] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const at = (b: ProductBatchRow | undefined) =>
    (location === 'store' ? b?.storeQty : b?.pharmacyQty) ?? 0
  const available = at(row)
  const typed = packsToSmallest(
    digitsOf(quantity),
    units.find((u) => u.id === unitId)?.size ?? 1,
  )
  const toSupplier = reason === 'sent_back_to_supplier'
  const noteNeeded = reason !== '' && reason !== 'expired'
  const errors = {
    quantity: typed <= 0 ? t('inventory:remove.errorQuantity') : undefined,
    reason: !reason ? t('inventory:remove.errorReason') : undefined,
    note:
      noteNeeded && !note.trim()
        ? t(
            toSupplier
              ? 'inventory:remove.errorSupplier'
              : 'inventory:remove.errorNote',
          )
        : undefined,
  }
  const name = productName(product)
  const words = (count: number) =>
    countWords(count, product.smallest_unit_name, lang)

  const save = () => {
    if (!row || !reason) return
    void runLocked(async () => {
      await recordStockRemoveOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        payload: {
          document_id: crypto.randomUUID(),
          movement_id: crypto.randomUUID(),
          product_id: product.id,
          batch_id: row.batch.id,
          location,
          quantity: typed,
          reason,
          note: note.trim() || null,
          doc_date: store.today,
        },
      })
      const done = t('inventory:remove.doneToast', {
        name,
        count: words(typed),
      })
      appFeedback.showToast({
        message:
          reason === 'damaged' || reason === 'expired'
            ? `${done} ${t('inventory:remove.keepBoxes')}`
            : done,
      })
      onClose()
    })
  }

  const confirm = () => {
    setChecked(true)
    if (!row || errors.quantity || errors.reason || errors.note) return
    if (typed > available) setAskShort(true)
    else save()
  }

  if (askShort) {
    return (
      <CountIsLowerDialog
        open
        onOpenChange={setAskShort}
        title={t('inventory:countLower.title')}
        lines={[
          t('inventory:countLower.line', {
            name,
            available: formatInteger(available, store.lang),
            typed: formatInteger(typed, store.lang),
          }),
        ]}
        body={t('inventory:remove.shortBody')}
        goBackLabel={t('inventory:countLower.goBack')}
        continueLabel={t('inventory:countLower.continue')}
        onContinue={save}
      />
    )
  }

  return (
    <Popup
      open
      roomy
      size="remove"
      title={t('inventory:remove.title', { name })}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <WsText size="item" tone="quiet">
          {t(`inventory:remove.after.${location}`, {
            count: words(available - typed),
          })}
        </WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('inventory:cancel')}
          </Button>
          <Button
            type="button"
            variant="remove"
            loading={submitting}
            onClick={confirm}
          >
            {t('inventory:remove.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WsNoteBar tone="warn" icon="alert-triangle" plain>
          {t('inventory:remove.warning')}
        </WsNoteBar>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <WsFieldBox flat label={t('inventory:product.location')}>
            <WsPlainSelect<StockLocation>
              flat
              ariaLabel={t('inventory:product.location')}
              value={location}
              options={[
                { value: 'store', label: t('inventory:places.store') },
                { value: 'pharmacy', label: t('inventory:places.pharmacy') },
              ]}
              onChange={setLocation}
            />
          </WsFieldBox>
          <WsFieldBox flat label={t('inventory:columns.batch')}>
            <WsPlainSelect
              flat
              ariaLabel={t('inventory:columns.batch')}
              value={batchId}
              options={known.map((b) => ({
                value: b.batch.id,
                label: batchWords(t, b.batch, lang),
              }))}
              onChange={setBatchId}
            />
          </WsFieldBox>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <WsFieldBox flat label={t('inventory:remove.available')}>
            <WsReadBox>{words(available)}</WsReadBox>
          </WsFieldBox>
          <WsField
            flat
            autoFocus
            digitsOnly
            grouped
            label={t('inventory:remove.quantity')}
            value={quantity}
            maxLength={7}
            error={checked ? errors.quantity : undefined}
            onChange={setQuantity}
          />
          <WsFieldBox flat label={t('inventory:columns.unit')}>
            <WsPlainSelect
              flat
              ariaLabel={t('inventory:columns.unit')}
              value={unitId}
              options={units.map((u) => ({
                value: u.id,
                label: unitWords(t, u),
              }))}
              onChange={setUnitId}
            />
          </WsFieldBox>
        </div>
        <WsFieldBox
          flat
          label={t('inventory:reason')}
          error={checked ? errors.reason : undefined}
        >
          <WsPlainSelect
            flat
            ariaLabel={t('inventory:reason')}
            placeholder={t('inventory:choose')}
            invalid={checked && Boolean(errors.reason)}
            value={reason}
            options={REASONS.map((value) => ({
              value,
              label: t(`inventory:remove.reasons.${value}`),
            }))}
            onChange={(next) => setReason(next as StockRemovalReason)}
          />
        </WsFieldBox>
        <WsField
          flat
          label={
            toSupplier
              ? t('inventory:receive.supplier')
              : noteNeeded
                ? t('inventory:note')
                : t('inventory:noteOptional')
          }
          value={note}
          maxLength={240}
          error={checked ? errors.note : undefined}
          onChange={setNote}
        />
      </div>
    </Popup>
  )
}
