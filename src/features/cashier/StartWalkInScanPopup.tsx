import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { CatalogBillItemOption } from '@/db/cashier'
import { formatMoney } from '@/lib/money'

export interface StartWalkInScanPopupProps {
  option: CatalogBillItemOption
  currency: string
  onClose: () => void
  onConfirm: () => void
}

export function StartWalkInScanPopup({
  option,
  currency,
  onClose,
  onConfirm,
}: StartWalkInScanPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])

  return (
    <Popup
      open
      size="md"
      title={t('cashier:scan.startWalkInTitle')}
      subtitle={t('cashier:scan.barcodeScan')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" variant="main" onClick={onConfirm}>
            {t('cashier:scan.startWalkInConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <ToneArea tone="main">
          <div className="flex flex-col gap-2.5">
            <WsText size="item" weight="bold">
              {option.displayLabel}
            </WsText>
            <WsText tone="quiet" numeric>
              {t('cashier:ws.quantityLine', { count: 1 })} ·{' '}
              {option.price !== null
                ? formatMoney(option.price, currency, i18n.language, true)
                : t('cashier:status.price_needed')}
            </WsText>
          </div>
        </ToneArea>
        <WsText>{t('cashier:scan.startWalkInBody')}</WsText>
      </div>
    </Popup>
  )
}
