import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { Notice } from '@/components/shared/Notice'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
  const [error, setError] = useState<string | undefined>(undefined)
  const { submitting, runLocked } = useSubmitLock()

  const methodOptions = useMemo<ChoiceOption<string>[]>(
    () =>
      clinicMethods.map((m) => ({
        value: m,
        label: paymentMethodLabel(t, m),
      })),
    [clinicMethods, t],
  )

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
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
    setError(undefined)
    void runLocked(async () => {
      await onConfirmRefund({ method, amount, reason: reason.trim() })
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('cashier:refund.title', { receipt: payment.receipt_number })}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {payment.provider || payment.payment_request_id ? (
            <Notice
              tone="warn"
              title={t('cashier:bill.mobileMoney.providerRefundByHand')}
            />
          ) : null}
          {payment.closing_id !== null ? (
            <Notice tone="info" title={t('cashier:refund.closedDayNotice')} />
          ) : null}
          {error ? <Notice tone="bad" title={error} /> : null}

          <div className="flex flex-col gap-1">
            <HelpText>
              {t('cashier:refund.originalAmountLabel', {
                amount: fmt(payment.amount),
              })}
            </HelpText>
            <HelpText>
              {t('cashier:refund.remainingLabel', {
                amount: fmt(remainingRefundable),
              })}
            </HelpText>
          </div>

          <Field
            label={t('cashier:refund.amountLabel')}
            type="number-formatted"
            autoFocus
            value={amountStr}
            onChange={(val) => {
              setAmountStr(val)
              if (error) setError(undefined)
            }}
          />

          <FieldGroup label={t('cashier:refund.methodLabel')}>
            <Choice
              ariaLabel={t('cashier:refund.methodLabel')}
              options={methodOptions}
              value={method}
              onChange={(val) => {
                setMethod(val)
                if (error) setError(undefined)
              }}
            />
          </FieldGroup>

          <Field
            label={t('cashier:refund.reasonLabel')}
            placeholder={t('cashier:refund.reasonPlaceholder')}
            maxLength={240}
            value={reason}
            onChange={(val) => {
              setReason(val)
              if (error) setError(undefined)
            }}
          />

          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" variant="danger" loading={submitting}>
              {t('cashier:refund.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
