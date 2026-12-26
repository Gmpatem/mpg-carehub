import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface InsufficientStockPopupProps {
  /** Counts in the smallest unit of the drug. */
  question: {
    name: string
    unit: string
    requested: number
    available: number
  } | null
  onClose: () => void
  onAddAnyway: () => void
}

export function InsufficientStockPopup({
  question,
  onClose,
  onAddAnyway,
}: InsufficientStockPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  if (!question) return null
  const { name, unit, requested, available } = question

  return (
    <Popup
      open
      size="md"
      title={t('cashier:bill.insufficientTitle')}
      subtitle={name}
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
      <div className="flex flex-col gap-6">
        <ToneArea tone="warn">
          <div className="flex flex-col gap-2">
            <WsText weight="bold" tone="warn" numeric>
              {t('cashier:bill.requestedCount', { count: requested, unit })}
            </WsText>
            <WsText tone="warn" numeric>
              {t('cashier:bill.availableCount', { count: available, unit })}
            </WsText>
          </div>
        </ToneArea>
        <WsText>{t('cashier:bill.checkAvailability')}</WsText>
      </div>
    </Popup>
  )
}
