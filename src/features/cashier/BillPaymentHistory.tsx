import { useTranslation } from 'react-i18next'
import { Fold } from '@/components/shared/Fold'
import { Status } from '@/components/shared/Status'
import {
  ActionLink,
  SharedIcon,
  WsDividerList,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { PaymentRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { formatDate, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { computePaymentRefundEligibility } from '@/rules/cashier'

/** Receipts of a bill, with refund and correct for who may do that. */
export function BillPaymentHistory({
  payments,
  staffNames,
  pendingIds,
  rejectedIds,
  currency,
  timeZone,
  canChange,
  onPrint,
  onDownload,
  onRefund,
  onCorrect,
}: {
  payments: readonly PaymentRecord[]
  staffNames: Readonly<Record<string, string>>
  /** Not on the server yet. */
  pendingIds?: ReadonlySet<string>
  rejectedIds?: ReadonlySet<string>
  currency: string
  timeZone: string | null
  canChange: boolean
  onPrint: (payment: PaymentRecord) => void
  onDownload?: (payment: PaymentRecord) => void
  onRefund: (payment: PaymentRecord) => void
  onCorrect: (payment: PaymentRecord) => void
}) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language

  const renderPayment = (payment: PaymentRecord) => {
    const may = computePaymentRefundEligibility(payment, payments)
    const original = payments.find((p) => p.id === payment.corrects_payment_id)
    const details = [
      `${formatDate(payment.taken_at, lang, timeZone)} ${formatTime(payment.taken_at, lang, timeZone)}`,
      paymentMethodLabel(t, payment.method),
      staffNames[payment.created_by],
      original
        ? t(
            payment.kind === 'refund'
              ? 'cashier:bill.refundOf'
              : 'cashier:bill.correctionOf',
            { receipt: original.receipt_number },
          )
        : null,
      payment.reference,
      payment.reason,
    ].filter(Boolean)
    return (
      <div
        key={payment.id}
        className="flex flex-wrap items-start justify-between gap-2 px-2 py-2"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <WsText weight="bold" numeric>
              {payment.receipt_number}
            </WsText>
            {payment.provider || payment.payment_request_id ? (
              <Status
                tone="info"
                label={t('cashier:bill.mobileMoney.confirmedByProvider')}
              />
            ) : null}
            {rejectedIds?.has(payment.id) ? (
              <Status tone="bad" label={t('cashier:status.not_saved')} />
            ) : pendingIds?.has(payment.id) ? (
              <Status tone="warn" label={t('cashier:status.waiting')} />
            ) : null}
          </div>
          <WsText size="label" tone="quiet" numeric>
            {details.join(' · ')}
          </WsText>
          {canChange && may.canRefund && payment.payment_request_id ? (
            <WsText size="label" tone="quiet">
              {t('cashier:bill.mobileMoney.providerRefundByHand')}
            </WsText>
          ) : null}
          <div className="flex items-center gap-8">
            <ActionLink size="label" onClick={() => onPrint(payment)}>
              {t('cashier:bill.print')}
            </ActionLink>
            {onDownload ? (
              <ActionLink size="label" onClick={() => onDownload(payment)}>
                {t('cashier:receiptOutput.downloadAction')}
              </ActionLink>
            ) : null}
            {canChange && may.canRefund ? (
              <ActionLink size="label" onClick={() => onRefund(payment)}>
                {t('cashier:bill.refund')}
              </ActionLink>
            ) : null}
            {canChange && may.canCorrect ? (
              <ActionLink size="label" onClick={() => onCorrect(payment)}>
                {t('cashier:bill.correct')}
              </ActionLink>
            ) : null}
          </div>
        </div>
        <WsText weight="bold" numeric>
          {formatMoney(payment.amount, currency, lang, true)}
        </WsText>
      </div>
    )
  }

  return (
    <Fold
      title={t('cashier:ws.paymentHistory')}
      icon={<SharedIcon name="history" />}
      summary={
        payments.length > 0
          ? t('cashier:ws.paymentCount', { count: payments.length })
          : undefined
      }
    >
      {payments.length === 0 ? (
        <div className="px-2">
          <WsText tone="quiet">{t('cashier:bill.noPayments')}</WsText>
        </div>
      ) : (
        <WsDividerList>{payments.map(renderPayment)}</WsDividerList>
      )}
    </Fold>
  )
}
