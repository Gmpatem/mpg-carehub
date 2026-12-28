import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SharedIcon,
  WsSummaryRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type {
  CashClosingRecord,
  CashHandoverRecord,
  ClinicRecord,
} from '@/db/types'
import { formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface CashReceivedPopupProps {
  clinic: ClinicRecord
  closing: CashClosingRecord
  handover: CashHandoverRecord
  cashierName: string
  computerLabel: string
  receiverName: string
  onClose: () => void
}

/** Shown after cash was received: what was counted, by whom, and the slip. */
export function CashReceivedPopup({
  clinic,
  closing,
  handover,
  cashierName,
  computerLabel,
  receiverName,
  onClose,
}: CashReceivedPopupProps) {
  const { t, i18n } = useTranslation(['reports', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const timeZone = clinic.time_zone
  const [printKey, setPrintKey] = useState<number | null>(null)
  const money = (value: number) =>
    formatMoney(value, clinic.currency, lang, true)

  return (
    <>
      <Popup
        open
        size="edit"
        title={t('reports:closings.receivedTitle')}
        subtitle={t('reports:closings.receivedSub')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        footerStart={
          <WsText tone="quiet">{t('reports:closings.receiptLinked')}</WsText>
        }
        footer={
          <>
            <Button variant="other" onClick={() => setPrintKey(Date.now())}>
              <SharedIcon name="printer" />
              {t('reports:closings.printSlip')}
            </Button>
            <Button variant="main" data-autofocus="true" onClick={onClose}>
              {t('reports:closings.done')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <ToneArea tone="ok">
            <WsText weight="bold" tone="ok" className="block">
              {t('reports:closings.actualReceived')}
            </WsText>
            <WsText size="cash" weight="bold" tone="ok" numeric>
              {money(handover.amount_received)}
            </WsText>
          </ToneArea>
          <WsSummaryRow
            label={t('reports:closings.colCashier')}
            value={cashierName}
          />
          <WsSummaryRow
            label={t('reports:closings.receivedByLabel')}
            value={receiverName}
          />
          <WsSummaryRow
            label={t('reports:closings.cashierCounted')}
            value={money(closing.counted_cash)}
          />
          <WsSummaryRow
            label={t('reports:closings.receivedAtLabel')}
            value={formatDateTime(handover.received_at, lang, timeZone)}
          />
          <WsSummaryRow
            label={t('reports:closings.handoverDifference')}
            value={money(handover.difference)}
            tone={handover.difference === 0 ? 'ink' : 'debt'}
          />
          {handover.reason ? (
            <div className="flex flex-col gap-1">
              <WsText tone="quiet">{t('reports:closings.reasonLabel')}</WsText>
              <WsText size="item">{handover.reason}</WsText>
            </div>
          ) : null}
          {handover.remark ? (
            <div className="flex flex-col gap-1">
              <WsText tone="quiet">{t('reports:closings.colRemark')}</WsText>
              <WsText size="item">{handover.remark}</WsText>
            </div>
          ) : null}
        </div>
      </Popup>

      <PrintPortal triggerKey={printKey} onAfterPrint={() => setPrintKey(null)}>
        {printKey ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
            }}
            title={t('reports:closings.slipTitle')}
            isClosingSummary
            dateLabel={formatDateTime(closing.closed_at, lang, timeZone)}
            cashierName={cashierName}
            computerLabel={computerLabel}
            currency={clinic.currency}
            countedCash={closing.counted_cash}
            difference={handover.difference}
            note={handover.reason}
            showHandoverLines
            receivedByName={receiverName}
            receivedAtLabel={formatDateTime(
              handover.received_at,
              lang,
              timeZone,
            )}
            receivedAmount={handover.amount_received}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
