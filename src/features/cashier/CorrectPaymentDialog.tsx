import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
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
import { maxCorrectableAmount } from '@/rules/cashier'

export function CorrectPaymentDialog({
  open,
  onOpenChange,
  payment,
  visitBalance,
  clinicMethods,
  currency,
  onConfirmCorrect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  payment: PaymentRecord
  visitBalance: number
  clinicMethods: readonly string[]
  currency: string
  onConfirmCorrect: (input: {
    newAmount: number
    newMethod: string
    newReference: string | null
    reason: string
  }) => Promise<void>
}) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const fmt = (v: number) => formatMoney(v, currency, lang, true)

  const [newAmountStr, setNewAmountStr] = useState(String(payment.amount))
  const [newMethod, setNewMethod] = useState(payment.method)
  const [newReference, setNewReference] = useState(payment.reference ?? '')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const methodOptions = useMemo(
    () =>
      clinicMethods.map((m) => ({
        value: m,
        label: paymentMethodLabel(t, m),
      })),
    [clinicMethods, t],
  )

  const cleanAmount = newAmountStr.replace(/[^\d]/g, '')
  const parsedAmount = cleanAmount === '' ? NaN : Number(cleanAmount)
  const maxAllowed = maxCorrectableAmount(payment.amount, visitBalance)

  const handleSubmit = () => {
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setError(t('cashier:correct.errorAmount'))
      return
    }
    if (parsedAmount > maxAllowed) {
      setError(t('cashier:correct.errorExceedsMax', { max: fmt(maxAllowed) }))
      return
    }
    if (!reason.trim()) {
      setError(t('cashier:correct.errorReason'))
      return
    }
    setError(null)
    void runLocked(async () => {
      await onConfirmCorrect({
        newAmount: parsedAmount,
        newMethod: parsedAmount > 0 ? newMethod : payment.method,
        newReference:
          parsedAmount > 0 && newMethod !== 'cash'
            ? newReference.trim() || null
            : null,
        reason: reason.trim(),
      })
    })
  }

  return (
    <Popup
      open={open}
      size="md"
      title={t('cashier:correct.title')}
      subtitle={t('cashier:correct.writtenLabel', {
        receipt: payment.receipt_number,
        amount: fmt(payment.amount),
        method: paymentMethodLabel(t, payment.method),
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
            variant="main"
            loading={submitting}
            onClick={handleSubmit}
          >
            {t('cashier:ws.saveCorrection')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {payment.closing_id !== null ? (
          <ToneArea tone="info" compact>
            <WsText size="label">{t('cashier:correct.closedDayNotice')}</WsText>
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
          <WsFieldLabel>{t('cashier:correct.newAmountLabel')}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t('cashier:correct.newAmountLabel')}
            value={newAmountStr}
            suffix={currency}
            size="item"
            selectOnFocus
            autoFocus
            onChange={(val) => {
              setNewAmountStr(val)
              if (error) setError(null)
            }}
          />
          <WsText size="label" tone="quiet">
            {t('cashier:correct.newAmountHelp')}
          </WsText>
        </div>

        {parsedAmount > 0 ? (
          <>
            <div className="flex flex-col gap-1.5">
              <WsFieldLabel>{t('cashier:correct.newMethodLabel')}</WsFieldLabel>
              <MethodTiles
                ariaLabel={t('cashier:correct.newMethodLabel')}
                options={methodOptions}
                value={newMethod}
                onChange={setNewMethod}
              />
            </div>
            {newMethod !== 'cash' ? (
              <div className="flex flex-col gap-1">
                <WsFieldLabel>
                  {t('cashier:correct.newReferenceLabel')}
                </WsFieldLabel>
                <WsTextInput
                  ariaLabel={t('cashier:correct.newReferenceLabel')}
                  maxLength={120}
                  placeholder={t('cashier:correct.referencePlaceholder')}
                  value={newReference}
                  onChange={setNewReference}
                />
              </div>
            ) : null}
          </>
        ) : null}

        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:correct.reasonLabel')}</WsFieldLabel>
          <WsTextInput
            ariaLabel={t('cashier:correct.reasonLabel')}
            placeholder={t('cashier:correct.reasonPlaceholder')}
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
