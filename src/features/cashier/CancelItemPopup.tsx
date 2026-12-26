import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { WsFieldLabel, WsTextInput } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface CancelItemPopupProps {
  itemName: string | null
  submitting: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

export function CancelItemPopup({
  itemName,
  submitting,
  onClose,
  onConfirm,
}: CancelItemPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (itemName) setReason('')
  }, [itemName])

  return (
    <Popup
      open={itemName !== null}
      size="md"
      title={t('cashier:bill.cancelItemTitle', { name: itemName ?? '' })}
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
      <div className="flex flex-col gap-1.5">
        <WsFieldLabel>{t('cashier:bill.cancelItemReasonLabel')}</WsFieldLabel>
        <WsTextInput
          ariaLabel={t('cashier:bill.cancelItemReasonLabel')}
          placeholder={t('cashier:bill.cancelItemReasonPlaceholder')}
          maxLength={240}
          focusedBorder
          value={reason}
          onChange={setReason}
        />
      </div>
    </Popup>
  )
}
