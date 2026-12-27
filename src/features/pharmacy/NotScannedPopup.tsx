import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

/** Asked only where scanning was begun: some boxes were not scanned. */
export function NotScannedPopup({
  names,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  names: readonly string[]
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  return (
    <Popup
      open
      title={t('pharmacy:dispense.notScannedTitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('pharmacy:dispense.goBack')}
          </Button>
          <Button type="button" variant="main" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <WsText size="item">
        {t('pharmacy:dispense.notScannedBody', { names: names.join(', ') })}
      </WsText>
    </Popup>
  )
}
