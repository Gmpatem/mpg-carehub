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
import type { PaymentRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { defaultRefundAmount } from '@/rules/cashier'

export function RefundPaymentDialog({
  open,
  onOpenChange,
  payment,
  remainingRefundable,
  visitBalance,
  clinicMethods,
  currency,
  onConfirmRefund,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  payment: PaymentRecord
  remainingRefundable: number
  visitBalance: number
  clinicMethods: readonly string[]
  currency: string
  onConfirmRefund: (input: {
    method: string
    amount: number
    reason: string
  }) => Promise<void>
}) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const fmt = (v: number) => formatMoney(v, currency, lang, true)

  const [amountStr, setAmountStr] = useState(
    String(defaultRefundAmount(remainingRefundable, visitBalance)),
  )
  const [method, setMethod] = useState(payment.method)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const methodOptions = useMemo(
    () =>
      clinicMethods.map((m) => ({
        value: m,
        label: paymentMethodLabel(t, m),
        icon: <SharedIcon name={m === 'cash' ? 'banknote' : 'smartphone'} />,
      })),
    [clinicMethods, t],
  )

  const handleSubmit = () => {
    const amount = Number(amountStr.replace(/[^\d]/g, ''))
    if (!Number.isFinite(amount) || amount <= 0) {
      setError(t('cashier:refund.errorAmount'))
      return
    }
    if (amount > remainingRefundable) {
      setError(
        t('cashier:refund.errorExceeds', { max: fmt(remainingRefundable) }),
      )
      return
    }
    if (!reason.trim()) {
      setError(t('cashier:refund.errorReason'))
      return
    }
    setError(null)
    void runLocked(async () => {
      await onConfirmRefund({ method, amount, reason: reason.trim() })
    })
  }

  return (
    <Popup
      open={open}
      size="md"
      title={t('cashier:refund.title', { receipt: payment.receipt_number })}
      subtitle={t('cashier:refund.originalAmountLabel', {
        amount: fmt(payment.amount),
      })}
      closeLabel={t('common:actions.close')}
      onClose={() => onOpenChange(false)}
      footer={
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => onOpenChange(false)}
          >
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={submitting}
            onClick={handleSubmit}
          >
            {t('cashier:refund.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ToneArea tone="main" label={t('cashier:ws.maxRefundable')}>
          <WsText size="cash" weight="bold" tone="main" numeric>
            {fmt(remainingRefundable)}
          </WsText>
        </ToneArea>

        {payment.provider || payment.payment_request_id ? (
          <ToneArea tone="warn" compact>
            <WsText size="label" tone="warn">
              {t('cashier:bill.mobileMoney.providerRefundByHand')}
            </WsText>
          </ToneArea>
        ) : null}

        {payment.closing_id !== null ? (
          <ToneArea tone="info" compact>
            <WsText size="label">{t('cashier:refund.closedDayNotice')}</WsText>
          </ToneArea>
        ) : null}

        {error ? (
          <ToneArea tone="bad" compact>
            <WsText size="label" tone="bad">
              {error}
            </WsText>
          </ToneArea>
        ) : null}

        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:refund.amountLabel')}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t('cashier:refund.amountLabel')}
            value={amountStr}
            suffix={currency}
            size="item"
            selectOnFocus
            autoFocus
            onChange={(val) => {
              setAmountStr(val)
              if (error) setError(null)
            }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <WsFieldLabel>{t('cashier:refund.methodLabel')}</WsFieldLabel>
          <MethodTiles
            ariaLabel={t('cashier:refund.methodLabel')}
            options={methodOptions}
            value={method}
            onChange={(val) => {
              setMethod(val)
              if (error) setError(null)
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:refund.reasonLabel')}</WsFieldLabel>
          <WsTextInput
            ariaLabel={t('cashier:refund.reasonLabel')}
            placeholder={t('cashier:refund.reasonPlaceholder')}
            maxLength={240}
            value={reason}
            onChange={(val) => {
              setReason(val)
              if (error) setError(null)
            }}
          />
        </div>
      </div>
    </Popup>
  )
}
