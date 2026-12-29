import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SharedIcon,
  WsRule,
  WsSummaryRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PaymentRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import {
  PaymentPanelFrame,
  type PaymentPanelFrameProps,
} from '@/features/cashier/PaymentPanelFrame'
import { formatMoney } from '@/lib/money'

export interface SavedPaymentInfo {
  visitId: string
  payment: PaymentRecord
  changeGiven: number | null
  /** Receipt preparation, download or the print request failed; the payment is saved. */
  printFailed: boolean
  receiptStatus?: 'preparing' | 'download' | 'both'
}

/** An Enter that saved the payment must not also open the next bill. */
const ENTER_PAUSE_MS = 350

export function PaymentSavedView({
  saved,
  balanceLeft,
  currency,
  nextBillName,
  canDispenseNow,
  onPrintAgain,
  onNextBill,
  onTakeRest,
  onDispenseNow,
  onNewBill,
  onReturnToAdmitted,
  ...frame
}: PaymentPanelFrameProps & {
  saved: SavedPaymentInfo
  balanceLeft: number
  currency: string
  nextBillName: string | null
  canDispenseNow: boolean
  onPrintAgain: () => void
  onNextBill: () => void
  onTakeRest: () => void
  onDispenseNow: () => void
  onNewBill: () => void
  onReturnToAdmitted?: () => void
}) {
  const { t, i18n } = useTranslation('cashier')
  const { payment, changeGiven, printFailed } = saved
  const fmt = (value: number) =>
    formatMoney(value, currency, i18n.language, true)

  const nextRef = useRef(onNextBill)
  useEffect(() => {
    nextRef.current = onNextBill
  })
  useEffect(() => {
    const shownAt = Date.now()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat) return
      if (Date.now() - shownAt < ENTER_PAUSE_MS) return
      const target = e.target
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, button, a, [role="dialog"]')
      ) {
        return
      }
      e.preventDefault()
      nextRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [payment.id])

  const nextButton = (
    <Button
      type="button"
      variant={balanceLeft > 0 ? 'other' : 'main'}
      size="lg"
      shortcut={t('cashier:ws.enterKey')}
      onClick={onNextBill}
      className="w-full overflow-hidden px-4"
    >
      <span className="min-w-0 truncate">
        {nextBillName
          ? t('cashier:ws.nextBillNamed', { name: nextBillName })
          : t('cashier:ws.nextBill')}
      </span>
    </Button>
  )

  return (
    <PaymentPanelFrame
      {...frame}
      foot={
        <>
          {balanceLeft > 0 ? (
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onTakeRest}
              className="w-full"
            >
              {t('cashier:bill.mobileMoney.takeTheRest')}
            </Button>
          ) : null}
          {nextButton}
          {canDispenseNow ? (
            <Button
              type="button"
              variant="other"
              onClick={onDispenseNow}
              className="w-full"
            >
              {t('cashier:payment.dispenseNow')}
            </Button>
          ) : null}
          {onReturnToAdmitted ? (
            <ActionLink onClick={onReturnToAdmitted}>
              {t('cashier:ws.returnToAdmittedList')}
            </ActionLink>
          ) : (
            <ActionLink onClick={onNewBill}>
              {t('cashier:ws.newBillKey')}
            </ActionLink>
          )}
        </>
      }
    >
      <ToneArea tone="ok" label={t('cashier:ws.paymentSaved')}>
        <WsText size="amount" weight="bold" tone="ok" numeric>
          {fmt(payment.amount)}
        </WsText>
      </ToneArea>

      <div className="flex flex-col gap-2">
        <WsText weight="bold" numeric>
          {t('cashier:payment.receiptLabel', {
            number: payment.receipt_number,
          })}
        </WsText>
        <WsText weight="semibold" tone="ok">
          {payment.payment_request_id
            ? t('cashier:ws.confirmedMethod', {
                method: paymentMethodLabel(t, payment.method),
              })
            : paymentMethodLabel(t, payment.method)}
        </WsText>
      </div>

      <WsRule />
      <WsSummaryRow
        label={t('cashier:ws.balanceRemaining')}
        value={fmt(balanceLeft)}
        tone={balanceLeft > 0 ? 'warn' : 'ok'}
      />

      {changeGiven ? (
        <ToneArea tone="ok" compact label={t('cashier:ws.changeToGive')}>
          <WsText size="cash" weight="bold" tone="ok" numeric>
            {fmt(changeGiven)}
          </WsText>
        </ToneArea>
      ) : null}

      {printFailed ? (
        <ToneArea tone="warn">
          <div className="flex flex-col gap-0.5">
            <WsText size="item" weight="semibold" tone="warn">
              {t('cashier:receiptOutput.attention')}
            </WsText>
            <WsText size="label" tone="warn">
              {t('cashier:receiptOutput.failed')}
            </WsText>
          </div>
        </ToneArea>
      ) : null}

      {!printFailed && saved.receiptStatus ? (
        <WsText size="label" tone="quiet">
          {t(`cashier:receiptOutput.${saved.receiptStatus}`)}
        </WsText>
      ) : null}

      {printFailed ? (
        <Button
          type="button"
          variant="other"
          onClick={onPrintAgain}
          className="w-full justify-start"
        >
          <SharedIcon name="printer" />
          <span>{t('cashier:ws.retryReceipt')}</span>
        </Button>
      ) : null}
    </PaymentPanelFrame>
  )
}
