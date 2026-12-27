import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { WsField } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

/** Takes a drug off the bill that nobody paid for or received. */
export function RemoveItemPopup({
  name,
  submitting,
  onConfirm,
  onClose,
}: {
  name: string
  submitting: boolean
  onConfirm: (reason: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const formId = useId()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  return (
    <Popup
      open
      title={t('pharmacy:newList.cancelTitle', { name })}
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
            loading={submitting}
          >
            {t('pharmacy:newList.cancelConfirm')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault()
          if (reason.trim()) onConfirm(reason.trim())
          else setError(t('pharmacy:newList.cancelError'))
        }}
      >
        <WsField
          label={t('pharmacy:newList.cancelReasonLabel')}
          placeholder={t('pharmacy:newList.cancelReasonPlaceholder')}
          value={reason}
          maxLength={240}
          required
          autoFocus
          error={error || undefined}
          onChange={(value) => {
            setError('')
            setReason(value)
          }}
        />
      </form>
    </Popup>
  )
}
