import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  RecordTitle,
  WsField,
  WsFieldBox,
  WsMoneyInput,
  WsSummaryRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { CashClosingRecord, CashHandoverRecord } from '@/db/types'
import { formatDayMonth, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { compareReceivedCash } from '@/rules/cashier'
import { receiveCashOp } from '@/sync/cashierOps'

export interface ReceiveCashPopupProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string
  staffId: string
  deviceId?: string
  closing: CashClosingRecord
  /** Set when an earlier receipt of this closing is put right. */
  correctsHandoverId?: string | null
  cashierName: string
  computerLabel: string
  onClose: () => void
  onReceived: (handover: CashHandoverRecord) => void
}

/** The receiver counts the money again; the amount starts empty on purpose. */
export function ReceiveCashPopup({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  deviceId,
  closing,
  correctsHandoverId = null,
  cashierName,
  computerLabel,
  onClose,
  onReceived,
}: ReceiveCashPopupProps) {
  const { t, i18n } = useTranslation(['reports', 'cashier', 'common'])
  const lang = i18n.language
  const formId = useId()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [remark, setRemark] = useState('')
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({})
  const { submitting, runLocked } = useSubmitLock()
  const money = (value: number) => formatMoney(value, currency, lang, true)

  const received = amount ? Number(amount) : null
  const { difference, needsReason } = compareReceivedCash({
    countedCash: closing.counted_cash,
    received,
    isCorrection: correctsHandoverId !== null,
  })
  const otherMethods = Object.entries(closing.expected_by_method).filter(
    ([method, value]) => method !== 'cash' && value !== 0,
  )

  const confirm = () => {
    const found = {
      amount:
        received === null ? t('reports:closings.amountRequired') : undefined,
      reason:
        needsReason && !reason.trim()
          ? t('reports:closings.reasonRequired')
          : undefined,
    }
    setErrors(found)
    if (received === null || found.reason) return
    void runLocked(async () => {
      const { handover } = await receiveCashOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        closingId: closing.id,
        countedCash: closing.counted_cash,
        amountReceived: received,
        reason: reason.trim() || null,
        remark: remark.trim() || null,
        correctsHandoverId,
      })
      onReceived(handover)
    })
  }

  return (
    <Popup
      open
      size="slip"
      wideMain
      title={
        correctsHandoverId
          ? t('reports:closings.receiveCorrectTitle')
          : t('reports:closings.receiveCash')
      }
      subtitle={
        difference
          ? t('reports:closings.receiveSubDifference')
          : t('reports:closings.receiveSub')
      }
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <Button type="button" variant="other" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
      }
      footer={
        <Button type="submit" form={formId} variant="main" loading={submitting}>
          {t('reports:closings.confirmReceive')}
        </Button>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          confirm()
        }}
      >
        <div className="flex flex-col gap-1">
          <RecordTitle>{cashierName}</RecordTitle>
          <WsText tone="quiet" numeric>
            {[
              computerLabel,
              t('reports:closings.closedAt', {
                date: formatDayMonth(closing.closed_at, lang, timeZone),
                time: formatTime(closing.closed_at, lang, timeZone),
              }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </WsText>
        </div>

        <ToneArea tone="main">
          <WsText weight="bold" tone="main" className="block">
            {t('reports:closings.cashierCounted')}
          </WsText>
          <WsText size="cash" weight="bold" tone="main" numeric>
            {money(closing.counted_cash)}
          </WsText>
        </ToneArea>

        <WsFieldBox
          label={t('reports:closings.amountReceivedLabel')}
          error={errors.amount}
        >
          <WsMoneyInput
            ariaLabel={t('reports:closings.amountReceivedLabel')}
            value={amount}
            suffix={currency}
            size="item"
            autoFocus
            onChange={(next) => {
              setAmount(next)
              setErrors({})
            }}
            onEnter={confirm}
          />
        </WsFieldBox>

        {difference === null ? null : (
          <ToneArea tone={difference === 0 ? 'ok' : 'warn'} compact>
            <WsText
              weight="bold"
              tone={difference === 0 ? 'ok' : 'warn'}
              className="mb-0.5 block"
              numeric
            >
              {difference === 0
                ? t('reports:closings.handoverMatches')
                : difference < 0
                  ? t('reports:closings.shortBy', {
                      amount: money(-difference),
                    })
                  : t('reports:closings.overBy', { amount: money(difference) })}
            </WsText>
            <WsText tone={difference === 0 ? 'ok' : 'warn'} numeric>
              {difference === 0
                ? t('reports:closings.noDifference', { amount: money(0) })
                : t('reports:closings.comparedWithCounted')}
            </WsText>
          </ToneArea>
        )}

        {needsReason ? (
          <WsField
            label={t('reports:closings.reasonLabel')}
            required
            maxLength={240}
            value={reason}
            error={errors.reason}
            onChange={(next) => {
              setReason(next)
              setErrors({})
            }}
          />
        ) : null}

        <WsField
          label={t('reports:closings.remarkLabel')}
          placeholder={t('reports:closings.remarkPlaceholder')}
          maxLength={300}
          value={remark}
          onChange={setRemark}
        />

        {otherMethods.length > 0 ? (
          <div className="flex flex-col gap-1">
            <WsText tone="quiet">
              {t('reports:closings.mobileMoneyInfo')}
            </WsText>
            {otherMethods.map(([method, value]) => (
              <WsSummaryRow
                key={method}
                label={paymentMethodLabel(t, method)}
                value={money(value)}
              />
            ))}
          </div>
        ) : null}
      </form>
    </Popup>
  )
}
