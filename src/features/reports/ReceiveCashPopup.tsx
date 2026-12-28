import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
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
  previousAmount?: number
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
  previousAmount,
  onClose,
  onReceived,
}: ReceiveCashPopupProps) {
  const { t, i18n } = useTranslation(['reports', 'cashier', 'common'])
  const lang = i18n.language
  const formId = useId()
  const [amount, setAmount] = useState(
    previousAmount == null ? '' : String(previousAmount),
  )
  const [reason, setReason] = useState('')
  const [remark, setRemark] = useState('')
  const [errors, setErrors] = useState<{
    amount?: string
    reason?: string
    save?: string
  }>({})
  const { submitting, runLocked } = useSubmitLock()
  const money = (value: number) => formatMoney(value, currency, lang, true)

  const received = amount ? Number(amount) : null
  const { difference, needsReason } = compareReceivedCash({
    countedCash: closing.counted_cash,
    received,
    isCorrection: correctsHandoverId !== null,
  })

  const confirm = () => {
    const found = {
      amount:
        received === null
          ? t('reports:closings.amountRequired')
          : !Number.isSafeInteger(received) || received < 0
            ? t('reports:office.amountInvalid')
            : undefined,
      reason:
        needsReason && !reason.trim()
          ? t('reports:closings.reasonRequired')
          : undefined,
    }
    setErrors(found)
    if (received === null || found.amount || found.reason) return
    void runLocked(async () => {
      try {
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
      } catch {
        setErrors({ save: t('reports:office.saveFailed') })
      }
    })
  }

  return (
    <Popup
      open
      size="edit"
      title={t(
        correctsHandoverId
          ? 'reports:office.correctCashTitle'
          : 'reports:office.receiveCashTitle',
        { name: cashierName },
      )}
      subtitle={`${computerLabel} · ${t('reports:closings.closedAt', { date: formatDayMonth(closing.closed_at, lang, timeZone), time: formatTime(closing.closed_at, lang, timeZone) })}`}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <WsText tone="quiet">
          {t(
            correctsHandoverId
              ? 'reports:office.correctionKeepsOriginal'
              : 'reports:office.physicalCashOnly',
          )}
        </WsText>
      }
      footer={
        <>
          <Button variant="other" disabled={submitting} onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="main"
            loading={submitting}
          >
            {t(
              correctsHandoverId
                ? 'reports:office.saveCorrection'
                : 'reports:closings.confirmReceive',
            )}
          </Button>
        </>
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
        <WsSummaryRow
          label={t('reports:closings.cashierCounted')}
          value={money(closing.counted_cash)}
        />
        {previousAmount != null ? (
          <WsSummaryRow
            label={t('reports:office.previouslyReceived')}
            value={money(previousAmount)}
          />
        ) : null}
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

        {errors.save ? (
          <ToneArea tone="bad">
            <WsText tone="bad">{errors.save}</WsText>
          </ToneArea>
        ) : null}
      </form>
    </Popup>
  )
}
