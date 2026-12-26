import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Money } from '@/components/shared/Money'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { PaymentRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'

export function PaymentSavedDialog({
  open,
  payment,
  currency,
  onPrintAgain,
  onTakeRest,
  onDispenseNow,
  onNewBill,
  onBackToCashier,
  onClose,
}: {
  open: boolean
  payment: PaymentRecord | null
  currency: string
  onPrintAgain: () => void
  onTakeRest?: () => void
  onDispenseNow?: () => void
  onNewBill: () => void
  onBackToCashier: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation(['cashier'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault()
        onNewBill()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onNewBill])

  if (!payment) return null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next ? onClose() : undefined)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('cashier:payment.savedTitle')}</DialogTitle>
          <DialogDescription>
            {t('cashier:payment.receiptLabel', {
              number: payment.receipt_number,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <BodyText>{paymentMethodLabel(t, payment.method)}</BodyText>
            <Money
              amount={payment.amount}
              currency={currency}
              locale={lang}
              showCurrency
              size="total"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="other" onClick={onPrintAgain}>
            {t('cashier:payment.printAgain')}
          </Button>
          {onTakeRest ? (
            <Button type="button" variant="other" onClick={onTakeRest}>
              {t('cashier:bill.mobileMoney.takeTheRest')}
            </Button>
          ) : null}
          <Button type="button" variant="other" onClick={onBackToCashier}>
            {t('cashier:payment.backToCashier')}
          </Button>
          {onDispenseNow ? (
            <Button type="button" variant="other" onClick={onDispenseNow}>
              {t('cashier:payment.dispenseNow')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="main"
            shortcut="F2"
            onClick={onNewBill}
          >
            {t('cashier:payment.newBill')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
