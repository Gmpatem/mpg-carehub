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

  const cleanAmount = newAmountStr.replace(/[^\d]/g, '')
  const parsedAmount = cleanAmount === '' ? NaN : Number(cleanAmount)
  const maxAllowed = maxCorrectableAmount(payment.amount, visitBalance)

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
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
    setError(undefined)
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('cashier:correct.title', { receipt: payment.receipt_number })}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {payment.closing_id !== null ? (
            <Notice tone="info" title={t('cashier:correct.closedDayNotice')} />
          ) : null}
          {error ? <Notice tone="bad" title={error} /> : null}

          <HelpText>
            {t('cashier:correct.writtenLabel', {
              amount: fmt(payment.amount),
              method: paymentMethodLabel(t, payment.method),
            })}
          </HelpText>

          <Field
            label={t('cashier:correct.newAmountLabel')}
            type="number-formatted"
            autoFocus
            value={newAmountStr}
            onChange={(val) => {
              setNewAmountStr(val)
              if (error) setError(undefined)
            }}
          />

          {parsedAmount > 0 ? (
            <>
              <FieldGroup label={t('cashier:correct.newMethodLabel')}>
                <Choice
                  ariaLabel={t('cashier:correct.newMethodLabel')}
                  options={methodOptions}
                  value={newMethod}
                  onChange={setNewMethod}
                />
              </FieldGroup>
              {newMethod !== 'cash' ? (
                <Field
                  label={t('cashier:correct.newReferenceLabel')}
                  maxLength={120}
                  value={newReference}
                  onChange={setNewReference}
                />
              ) : null}
            </>
          ) : null}

          <Field
            label={t('cashier:correct.reasonLabel')}
            placeholder={t('cashier:correct.reasonPlaceholder')}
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
            <Button type="submit" variant="main" loading={submitting}>
              {t('cashier:correct.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
