import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SharedIcon,
  WsFieldLabel,
  WsMoneyInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface PaymentEarlierPopupProps {
  open: boolean
  currency: string
  timeZone?: string | null
  clinicMethods: readonly string[]
  balance: number
  isAdmitted: boolean
  submitting: boolean
  onClose: () => void
  onSave: (input: {
    amount: number
    method: string
    reference: string | null
    takenAtIso: string
  }) => Promise<void>
}

export function PaymentEarlierPopup({
  open,
  currency,
  timeZone,
  clinicMethods,
  balance,
  isAdmitted,
  submitting,
  onClose,
  onSave,
}: PaymentEarlierPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const initialParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const [amountStr, setAmountStr] = useState('')
  const [method, setMethod] = useState(clinicMethods[0] ?? 'cash')
  const [reference, setReference] = useState('')
  const [dateStr, setDateStr] = useState(initialParts.date)
  const [timeStr, setTimeStr] = useState(initialParts.time)
  const [error, setError] = useState<string | null>(null)

  const handleSave = () => {
    const num = Number(amountStr.replace(/[^\d]/g, ''))
    if (!Number.isFinite(num) || num <= 0) {
      setError(t('cashier:payment.errorAmountPositive'))
      return
    }
    if (!isAdmitted && num > Math.max(0, balance)) {
      setError(
        t('cashier:payment.errorExceedsBalance', {
          balance: formatMoney(Math.max(0, balance), currency, lang, true),
        }),
      )
      return
    }
    const iso = localHospitalDateTimeToIso(dateStr, timeStr, timeZone)
    if (!iso) {
      setError(t('cashier:payment.errorDate'))
      return
    }
    setError(null)
    void onSave({
      amount: num,
      method,
      reference: method === 'cash' ? null : reference.trim() || null,
      takenAtIso: iso,
    })
  }

  return (
    <Popup
      open={open}
      size="md"
      title={t('cashier:ws.paymentTakenEarlier')}
      subtitle={t('cashier:ws.paymentTakenEarlierSub')}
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
            onClick={handleSave}
          >
            {t('cashier:ws.saveAndPrint')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? (
          <ToneArea tone="bad" compact>
            <WsText size="label" tone="bad">
              {error}
            </WsText>
          </ToneArea>
        ) : null}
        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:payment.amountLabel')}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t('cashier:payment.amountLabel')}
            value={amountStr}
            suffix={currency}
            size="item"
            autoFocus
            onChange={(digits) => {
              setAmountStr(digits)
              if (error) setError(null)
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <WsFieldLabel>{t('cashier:payment.methodLabel')}</WsFieldLabel>
          <MethodTiles
            ariaLabel={t('cashier:payment.methodLabel')}
            value={method}
            onChange={setMethod}
            options={clinicMethods.map((m) => ({
              value: m,
              label: paymentMethodLabel(t, m),
              icon: (
                <SharedIcon name={m === 'cash' ? 'banknote' : 'smartphone'} />
              ),
            }))}
          />
        </div>
        {method !== 'cash' ? (
          <div className="flex flex-col gap-1">
            <WsFieldLabel>{t('cashier:ws.transactionReference')}</WsFieldLabel>
            <WsTextInput
              ariaLabel={t('cashier:ws.transactionReference')}
              value={reference}
              placeholder={t('cashier:ws.referencePlaceholder')}
              onChange={setReference}
            />
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <WsFieldLabel>{t('cashier:payment.takenOnDateLabel')}</WsFieldLabel>
            <WsTextInput
              type="date"
              ariaLabel={t('cashier:payment.takenOnDateLabel')}
              value={dateStr}
              onChange={setDateStr}
            />
          </div>
          <div className="flex flex-col gap-1">
            <WsFieldLabel>{t('cashier:payment.takenOnTimeLabel')}</WsFieldLabel>
            <WsTextInput
              type="time"
              ariaLabel={t('cashier:payment.takenOnTimeLabel')}
              value={timeStr}
              onChange={setTimeStr}
            />
          </div>
        </div>
      </div>
    </Popup>
  )
}
