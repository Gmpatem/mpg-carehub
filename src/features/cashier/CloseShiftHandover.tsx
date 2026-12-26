import { useTranslation } from 'react-i18next'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspaceSplit } from '@/components/shared/Workspace'
import {
  SharedIcon,
  SubHeading,
  WsRule,
  WsSummaryRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { CashierRecentClosingRow } from '@/db/cashier'
import {
  expectedCashOf,
  receiverInSentence,
  receiverTitle,
  shiftSteps,
} from '@/features/cashier/closeShift'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { isNoCashClosing } from '@/rules/reports'

/** The shift is closed: where its cash is now. */
export function CloseShiftHandover({
  row,
  receiver,
  handoverEnabled,
  currency,
  timeZone,
  canPrint,
  onPrint,
  onBackToCashier,
}: {
  row: CashierRecentClosingRow
  receiver: string | null | undefined
  handoverEnabled: boolean
  currency: string
  timeZone: string | null
  canPrint: boolean
  onPrint: () => void
  onBackToCashier: () => void
}) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language
  const fmt = (value: number) => formatMoney(value, currency, lang, true)
  const { closing, effectiveHandover: received } = row
  const noCash = isNoCashClosing(closing)
  const hasHandover = Boolean(received) || (handoverEnabled && !noCash)

  return (
    <WorkspaceSplit
      left={
        <>
          <div className="flex flex-wrap items-center gap-6">
            <SubHeading size="section">
              {t('cashier:closeWs.cashHandover')}
            </SubHeading>
            {received ? (
              <Status tone="ok" label={t('cashier:closeDay.receivedState')} />
            ) : hasHandover ? (
              <Status
                tone="warn"
                label={t('cashier:closeWs.awaitingHandover')}
              />
            ) : (
              <Status
                tone="disabled"
                label={t('cashier:closeWs.noCashToHandOver')}
              />
            )}
          </div>
          {hasHandover ? (
            <>
              <ShiftSteps
                steps={shiftSteps(t, Boolean(received))}
                className="pt-3"
              />
              <WsRule />
            </>
          ) : null}
          <div className="flex flex-col gap-4 px-2.5">
            <WsSummaryRow
              label={t('cashier:closeDay.expectedCashLabel')}
              value={fmt(expectedCashOf(row))}
            />
            <WsSummaryRow
              label={t('cashier:closeWs.colCashCounted')}
              value={fmt(closing.counted_cash)}
            />
            <WsSummaryRow
              label={t('cashier:closeWs.colCashDiff')}
              value={fmt(closing.difference)}
              tone={closing.difference === 0 ? 'ok' : 'warn'}
            />
          </div>
          {received ? (
            <ToneArea tone="ok">
              <WsText weight="bold" tone="ok" className="block">
                {t('cashier:closeWs.receivedByName', {
                  name: row.receivedByName ?? '—',
                })}
              </WsText>
              <WsText tone="ok" numeric>
                {t('cashier:closeWs.receivedWhenAmount', {
                  when: `${formatDayMonthYear(received.received_at, lang, timeZone)} · ${formatTime(received.received_at, lang, timeZone)}`,
                  amount: fmt(received.amount_received),
                })}
              </WsText>
            </ToneArea>
          ) : hasHandover ? (
            <ToneArea tone="main">
              <WsText weight="bold" tone="main" className="block">
                {t('cashier:closeWs.giveCashTo', {
                  receiver: receiverInSentence(t, receiver),
                })}
              </WsText>
              <WsText tone="main">
                {t('cashier:closeWs.receiverConfirmsIn')}
              </WsText>
            </ToneArea>
          ) : null}
        </>
      }
      right={
        <>
          <SubHeading size="section">
            {t('cashier:closeWs.handoverSummary')}
          </SubHeading>
          <ToneArea
            tone={received ? 'ok' : 'main'}
            label={t(
              received
                ? 'cashier:closeWs.cashReceived'
                : hasHandover
                  ? 'cashier:closeWs.cashToHandOver'
                  : 'cashier:closeWs.colCashCounted',
            )}
          >
            <WsText
              size="cash"
              weight="bold"
              tone={received ? 'ok' : 'main'}
              numeric
            >
              {fmt(received ? received.amount_received : closing.counted_cash)}
            </WsText>
          </ToneArea>
          {hasHandover ? (
            <>
              <WsSummaryRow
                label={t('cashier:closeWs.receiver')}
                value={receiverTitle(t, receiver)}
              />
              <WsSummaryRow
                label={t('cashier:closeWs.handoverDifference')}
                value={
                  received
                    ? fmt(received.difference)
                    : t('cashier:closeWs.notConfirmed')
                }
                tone={
                  !received
                    ? 'quiet'
                    : received.difference === 0
                      ? 'ok'
                      : 'warn'
                }
              />
            </>
          ) : null}
          <div className="flex flex-1 flex-col justify-end gap-4">
            <Button
              type="button"
              variant="other"
              size="lg"
              disabled={!canPrint}
              onClick={onPrint}
              className="w-full justify-start"
            >
              <SharedIcon name="printer" />
              <span>{t('cashier:closeWs.printShiftSummary')}</span>
            </Button>
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onBackToCashier}
              className="w-full"
            >
              {t('cashier:closeDay.backToCashier')}
            </Button>
          </div>
        </>
      }
    />
  )
}
