import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  WsFieldLabel,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface UndoDischargePopupProps {
  open: boolean
  submitting: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

export function UndoDischargePopup({
  open,
  submitting,
  onClose,
  onConfirm,
}: UndoDischargePopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  return (
    <Popup
      open={open}
      size="md"
      title={t('cashier:admission.undoTitle')}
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
            {t('cashier:admission.undoDischarge')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ToneArea tone="warn" compact>
          <WsText tone="warn">{t('cashier:admission.undoBody')}</WsText>
        </ToneArea>
        <div className="flex flex-col gap-1.5">
          <WsFieldLabel>{t('cashier:admission.undoReason')}</WsFieldLabel>
          <WsTextInput
            ariaLabel={t('cashier:admission.undoReason')}
            maxLength={240}
            focusedBorder
            value={reason}
            onChange={setReason}
          />
        </div>
      </div>
    </Popup>
  )
}
