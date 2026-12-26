import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface InsufficientStockPopupProps {
  itemName: string | null
  onClose: () => void
  onAddAnyway: () => void
}

export function InsufficientStockPopup({
  itemName,
  onClose,
  onAddAnyway,
}: InsufficientStockPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])

  return (
    <Popup
      open={itemName !== null}
      size="md"
      title={t('cashier:bill.outOfStockTitle', { name: itemName ?? '' })}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" variant="main" onClick={onAddAnyway}>
            {t('cashier:bill.outOfStockContinue')}
          </Button>
        </>
      }
    >
      <ToneArea tone="warn">
        <WsText tone="warn">{t('cashier:bill.outOfStockBody')}</WsText>
      </ToneArea>
    </Popup>
  )
}
