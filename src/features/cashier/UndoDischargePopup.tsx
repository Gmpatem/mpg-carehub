import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsField, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface UndoDischargePopupProps {
  /** "Grace Ewane · V-01869" */
  subtitle: string
  /** "Room 1 · Bed 4", empty when it is not known. */
  previousRoom: string
  submitting: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

export function UndoDischargePopup({
  subtitle,
  previousRoom,
  submitting,
  onClose,
  onConfirm,
}: UndoDischargePopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const formId = useId()
  const [reason, setReason] = useState('')

  return (
    <Popup
      open
      size="edit"
      title={t('cashier:admission.undoTitle')}
      subtitle={subtitle}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="danger"
            disabled={!reason.trim()}
            loading={submitting}
          >
            {t('cashier:admission.undoDischarge')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (reason.trim()) onConfirm(reason.trim())
        }}
      >
        <ToneArea tone="warn">
          <WsText weight="bold" tone="warn" className="mb-1 block">
            {t('cashier:admission.undoBody')}
          </WsText>
          <WsText tone="warn">{t('cashier:admission.undoBodyHint')}</WsText>
        </ToneArea>
        <WsField
          label={t('cashier:admission.undoReason')}
          required
          autoFocus
          maxLength={240}
          value={reason}
          onChange={setReason}
        />
        {previousRoom ? (
          <WsText tone="quiet">
            {t('cashier:admission.previousRoom', { place: previousRoom })}
          </WsText>
        ) : null}
      </form>
    </Popup>
  )
}
