import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsField, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface CancelItemPopupProps {
  /** Name and amount of the row. */
  itemLine: string
  submitting: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

export function CancelItemPopup({
  itemLine,
  submitting,
  onClose,
  onConfirm,
}: CancelItemPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [reason, setReason] = useState('')

  return (
    <Popup
      open
      size="md"
      title={t('cashier:bill.cancelItemTitle')}
      subtitle={itemLine}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={!reason.trim()}
            loading={submitting}
            onClick={() => onConfirm(reason.trim())}
          >
            {t('cashier:bill.cancelItemConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <ToneArea tone="warn">
          <div className="flex flex-col gap-1">
            <WsText weight="bold" tone="warn">
              {t('cashier:bill.cancelStaysVisible')}
            </WsText>
            <WsText tone="warn">{t('cashier:bill.cancelRecalculates')}</WsText>
          </div>
        </ToneArea>
        <WsField
          label={t('cashier:bill.cancelItemReasonLabel')}
          placeholder={t('cashier:bill.cancelItemReasonPlaceholder')}
          maxLength={240}
          autoFocus
          value={reason}
          onChange={setReason}
        />
      </div>
    </Popup>
  )
}
