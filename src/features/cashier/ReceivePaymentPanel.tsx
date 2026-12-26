import { useTranslation } from 'react-i18next'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SharedIcon,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  PaymentForm,
  type PaymentFormProps,
} from '@/features/cashier/PaymentForm'
import { PaymentPanelFrame } from '@/features/cashier/PaymentPanelFrame'
import {
  PaymentSavedView,
  type SavedPaymentInfo,
} from '@/features/cashier/PaymentSavedView'
import { PaymentWaitingView } from '@/features/cashier/PaymentWaitingView'
import { formatMoney } from '@/lib/money'

export interface ReceivePaymentPanelProps extends PaymentFormProps {
  missingPriceCount: number
  saved: SavedPaymentInfo | null
  /** Nobody waits here any more for the request under way. */
  stoppedWaiting: boolean
  nextBillName: string | null
  canDispenseNow: boolean
  onStopWaiting: () => void
  onPrintAgain: () => void
  onNextBill: () => void
  onTakeRest: () => void
  onDispenseNow: () => void
  onNewBill: () => void
  onBackToQueue: () => void
}

/** Shows the one thing that can be done now with the money of this bill. */
export function ReceivePaymentPanel({
  missingPriceCount,
  saved,
  stoppedWaiting,
  nextBillName,
  canDispenseNow,
  onStopWaiting,
  onPrintAgain,
  onNextBill,
  onTakeRest,
  onDispenseNow,
  onNewBill,
  onBackToQueue,
  ...form
}: ReceivePaymentPanelProps) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const { back, className, currency, balance, isAdmitted, waitingRequest } =
    form
  const frame = { back, className }

  if (saved) {
    return (
      <PaymentSavedView
        {...frame}
        saved={saved}
        balanceLeft={Math.max(0, balance)}
        currency={currency}
        nextBillName={nextBillName}
        canDispenseNow={canDispenseNow}
        onPrintAgain={onPrintAgain}
        onNextBill={onNextBill}
        onTakeRest={onTakeRest}
        onDispenseNow={onDispenseNow}
        onNewBill={onNewBill}
        onReturnToAdmitted={form.onReturnToAdmitted}
      />
    )
  }

  if (waitingRequest && !stoppedWaiting) {
    return (
      <PaymentWaitingView
        {...frame}
        request={waitingRequest}
        currency={currency}
        isSample={form.isSample}
        checking={form.checkingRequest}
        onCheck={form.onCheckRequest}
        onStopWaiting={onStopWaiting}
        onBackToQueue={onBackToQueue}
      />
    )
  }

  if (missingPriceCount > 0) {
    return (
      <PaymentPanelFrame
        {...frame}
        foot={
          form.isWalkIn ? undefined : (
            <ActionLink onClick={form.onPayLater}>
              {t('cashier:ws.payLater')}
            </ActionLink>
          )
        }
      >
        <ToneArea tone="warn">
          <div className="flex items-start gap-2">
            <SharedIcon name="alert-triangle" />
            <div className="flex flex-col gap-1">
              <WsText size="item" weight="semibold" tone="warn">
                {t('cashier:status.price_needed')}
              </WsText>
              <WsText tone="warn">{t('cashier:queue.priceMissingHelp')}</WsText>
            </div>
          </div>
        </ToneArea>
      </PaymentPanelFrame>
    )
  }

  if (balance <= 0 && !isAdmitted && !form.depositMode) {
    return (
      <PaymentPanelFrame
        {...frame}
        foot={
          <>
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onNextBill}
              className="w-full overflow-hidden px-4"
            >
              <span className="min-w-0 truncate">
                {nextBillName
                  ? t('cashier:ws.nextBillNamed', { name: nextBillName })
                  : t('cashier:ws.backToQueue')}
              </span>
            </Button>
            {canDispenseNow ? (
              <ActionLink onClick={onDispenseNow}>
                {t('cashier:payment.dispenseNow')}
              </ActionLink>
            ) : null}
          </>
        }
      >
        <ToneArea
          tone={balance < 0 ? 'warn' : 'ok'}
          label={
            balance < 0
              ? t('cashier:bill.toGiveBack')
              : t('cashier:status.paid')
          }
        >
          <div className="flex flex-col gap-1">
            <WsText
              size="cash"
              weight="bold"
              tone={balance < 0 ? 'warn' : 'ok'}
              numeric
            >
              {formatMoney(Math.abs(balance), currency, i18n.language, true)}
            </WsText>
            <WsText size="label" tone="quiet">
              {balance < 0
                ? t('cashier:bill.giveBackHint')
                : t('cashier:queue.paidHelp')}
            </WsText>
          </div>
        </ToneArea>
      </PaymentPanelFrame>
    )
  }

  return <PaymentForm {...form} />
}
