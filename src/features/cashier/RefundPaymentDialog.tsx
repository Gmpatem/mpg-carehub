import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '@/components/shared/Field'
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
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { defaultRefundAmount } from '@/rules/cashier'

export function RefundPaymentDialog({
  open,
  onOpenChange,
  payment,
  remainingRefundable,
  visitBalance,
  currency,
  onConfirmRefund,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  payment: PaymentRecord
  remainingRefundable: number
  visitBalance: number
  currency: string
  onConfirmRefund: (input: { amount: number; reason: string }) => Promise<void>
}) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const fmt = (v: number) => formatMoney(v, currency, lang, true)

  const [amountStr, setAmountStr] = useState(
    String(defaultRefundAmount(remainingRefundable, visitBalance)),
  )
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const { submitting, runLocked } = useSubmitLock()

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
      await onConfirmRefund({ amount, reason: reason.trim() })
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
