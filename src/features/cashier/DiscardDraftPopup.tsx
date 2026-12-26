import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

/** Asks once before typed rows are thrown away. */
export function DiscardDraftPopup({
  onClose,
  onDiscard,
}: {
  onClose: () => void
  onDiscard: () => void
}) {
  const { t } = useTranslation(['cashier', 'common'])
  return (
    <Popup
      open
      size="slip"
      title={t('cashier:ws.discardTitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('cashier:ws.keepDraft')}
          </Button>
          <Button type="button" variant="danger" onClick={onDiscard}>
            {t('cashier:ws.discardDraft')}
          </Button>
        </>
      }
    >
      <WsText>{t('cashier:ws.discardBody')}</WsText>
    </Popup>
  )
}
