import { useTranslation } from 'react-i18next'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SharedIcon,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PaymentRequestRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import {
  PaymentPanelFrame,
  type PaymentPanelFrameProps,
} from '@/features/cashier/PaymentPanelFrame'
import { formatMoney } from '@/lib/money'
import { paymentRequestAge } from '@/rules/cashier'

/** A payment request is on its way to a phone. */
export function PaymentWaitingView({
  request,
  currency,
  isSample,
  checking,
  onCheck,
  onStopWaiting,
  onBackToQueue,
  ...frame
}: PaymentPanelFrameProps & {
  request: PaymentRequestRecord
  currency: string
  isSample: boolean
  checking: boolean
  onCheck: () => void
  onStopWaiting: () => void
  onBackToQueue: () => void
}) {
  const { t, i18n } = useTranslation('cashier')
  return (
    <PaymentPanelFrame
      {...frame}
      foot={
        <>
          <Button
            type="button"
            variant="main"
            size="lg"
            onClick={onBackToQueue}
            className="w-full"
          >
            {t('cashier:ws.backToQueue')}
          </Button>
          <WsText size="label" tone="quiet">
            {t('cashier:ws.requestPendingNoReceipt')}
          </WsText>
        </>
      }
    >
      <ToneArea tone="main" label={t('cashier:ws.requestedAmount')}>
        <WsText size="amount" weight="bold" tone="main" numeric>
          {formatMoney(request.amount, currency, i18n.language, true)}
        </WsText>
      </ToneArea>

      <ToneArea tone="warn">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <SharedIcon name="clock" tone="warn" />
            <WsText size="item" weight="semibold" tone="warn">
              {t('cashier:ws.waitingForPhoneApproval')}
            </WsText>
          </div>
          <WsText tone="quiet" numeric>
            {paymentMethodLabel(t, request.method)} · {request.phone_masked}
          </WsText>
          <WsText weight="bold" tone="warn">
            {t('cashier:ws.notYetPaid')}
          </WsText>
        </div>
      </ToneArea>

      {isSample ? (
        <WsText size="label" weight="semibold" tone="warn">
          {t('cashier:bill.mobileMoney.testNotice')}
        </WsText>
      ) : null}
      <WsText tone="quiet">
        {t('cashier:ws.requestRemainsVisible')}
        {paymentRequestAge(request.asked_at, new Date()).justSent
          ? ` ${t('cashier:bill.mobileMoney.wait5mHint')}`
          : ''}
      </WsText>

      <Button
        type="button"
        variant="other"
        loading={checking}
        onClick={onCheck}
        className="w-full"
      >
        {t('cashier:ws.checkStatus')}
      </Button>

      <ActionLink tone="danger" onClick={onStopWaiting} className="self-center">
        {t('cashier:bill.mobileMoney.stopWaiting')}
      </ActionLink>
    </PaymentPanelFrame>
  )
}
