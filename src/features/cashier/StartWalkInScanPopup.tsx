import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { CatalogBillItemOption } from '@/db/cashier'
import { formatMoney } from '@/lib/money'

export interface StartWalkInScanPopupProps {
  option: CatalogBillItemOption | null
  currency: string
  submitting: boolean
  onClose: () => void
  onConfirm: () => void
}

export function StartWalkInScanPopup({
  option,
  currency,
  submitting,
  onClose,
  onConfirm,
}: StartWalkInScanPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'

  return (
    <Popup
      open={option !== null}
      size="md"
      title={t('cashier:scan.startWalkInTitle', {
        name: option?.displayLabel ?? '',
      })}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={submitting}
            onClick={onConfirm}
          >
            {t('cashier:scan.startWalkInConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {option ? (
          <ToneArea tone="main">
            <div className="flex flex-col gap-0.5">
              <WsText size="item" weight="semibold">
                {option.displayLabel}
              </WsText>
              <WsText size="label" tone="quiet">
                {option.price !== null
                  ? formatMoney(option.price, currency, lang, true)
                  : t('cashier:status.price_needed')}
              </WsText>
            </div>
          </ToneArea>
        ) : null}
        <WsText tone="quiet">{t('cashier:scan.startWalkInBody')}</WsText>
      </div>
    </Popup>
  )
}
