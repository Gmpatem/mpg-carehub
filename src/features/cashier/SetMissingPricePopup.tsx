import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  WsFieldLabel,
  WsMoneyInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'

export interface SetMissingPricePopupProps {
  /** Name and quantity of the row. */
  itemLine: string
  currency: string
  submitting: boolean
  onClose: () => void
  onConfirm: (price: number) => void
}

export function SetMissingPricePopup({
  itemLine,
  currency,
  submitting,
  onClose,
  onConfirm,
}: SetMissingPricePopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [digits, setDigits] = useState('')
  const valid = digits.length > 0
  const label = t('cashier:bill.unitPriceIn', { currency })

  return (
    <Popup
      open
      size="md"
      title={t('cashier:bill.setPriceTitle')}
      subtitle={itemLine}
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
            onClick={() => onConfirm(Number(digits))}
          >
            {t('cashier:bill.savePrice')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <ToneArea tone="warn">
          <div className="flex flex-col gap-1">
            <WsText weight="bold" tone="warn">
              {t('cashier:bill.priceMissing')}
            </WsText>
            <WsText tone="warn">{t('cashier:bill.priceMissingBlocks')}</WsText>
          </div>
        </ToneArea>
        <div className="flex flex-col gap-1.5">
          <WsFieldLabel>{label}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={label}
            value={digits}
            size="item"
            autoFocus
            onChange={setDigits}
            onEnter={() => valid && onConfirm(Number(digits))}
          />
        </div>
      </div>
    </Popup>
  )
}
