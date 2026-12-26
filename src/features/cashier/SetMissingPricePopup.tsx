import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { WsFieldLabel, WsMoneyInput } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface SetMissingPricePopupProps {
  itemName: string | null
  currency: string
  submitting: boolean
  onClose: () => void
  onConfirm: (price: number) => void
}

export function SetMissingPricePopup({
  itemName,
  currency,
  submitting,
  onClose,
  onConfirm,
}: SetMissingPricePopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [priceStr, setPriceStr] = useState('')

  useEffect(() => {
    if (itemName) setPriceStr('')
  }, [itemName])

  const parsed = Number(priceStr.replace(/[^\d]/g, ''))
  const valid =
    priceStr.trim().length > 0 && Number.isFinite(parsed) && parsed >= 0

  return (
    <Popup
      open={itemName !== null}
      size="md"
      title={t('cashier:bill.setPriceTitle', { name: itemName ?? '' })}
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
            disabled={!valid}
            loading={submitting}
            onClick={() => valid && onConfirm(parsed)}
          >
            {t('cashier:bill.savePrice')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <WsFieldLabel>{t('cashier:bill.unitPriceLabel')}</WsFieldLabel>
        <WsMoneyInput
          ariaLabel={t('cashier:bill.unitPriceLabel')}
          value={priceStr}
          suffix={currency}
          size="item"
          autoFocus
          onChange={setPriceStr}
          onEnter={() => valid && onConfirm(parsed)}
        />
      </div>
    </Popup>
  )
}
