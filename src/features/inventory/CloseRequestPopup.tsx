import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WsReadBox } from '@/components/shared/CardParts'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import { WsField, WsFieldBox, WsText } from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { StockRequestViewRow } from '@/db/stock'
import { requestNumber } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { closeStockRequestOp } from '@/sync/stockApply'

/** Ends a request that cannot be supplied. The pharmacy reads the reason. */
export function CloseRequestPopup({
  store,
  request,
  onClose,
}: {
  store: Store
  request: StockRequestViewRow
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()
  const missing = checked && !reason.trim()

  const confirm = () => {
    setChecked(true)
    if (!reason.trim()) return
    void runLocked(async () => {
      await closeStockRequestOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        payload: { request_id: request.id, reason: reason.trim() },
      })
      appFeedback.showToast({ message: t('inventory:requests.closedToast') })
      onClose()
    })
  }

  return (
    <Popup
      open
      roomy
      title={t('inventory:requests.closeTitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <WsText size="item" tone={missing ? 'bad' : 'quiet'}>
          {t('inventory:reasonRequired')}
        </WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="remove"
            loading={submitting}
            onClick={confirm}
          >
            {t('inventory:requests.close')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WsNoteBar tone="warn" icon="alert-triangle" plain>
          {t('inventory:requests.closeWarning')}
        </WsNoteBar>
        <WsFieldBox flat label={t('inventory:requests.request')}>
          <WsReadBox>
            {`${requestNumber(request.id)} · ${t('inventory:places.pharmacy')}`}
          </WsReadBox>
        </WsFieldBox>
        <WsField
          flat
          autoFocus
          label={t('inventory:reason')}
          value={reason}
          maxLength={240}
          error={missing ? t('inventory:requests.reasonMissing') : undefined}
          onChange={setReason}
        />
      </div>
    </Popup>
  )
}
