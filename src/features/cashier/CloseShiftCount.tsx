import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspaceSplit } from '@/components/shared/Workspace'
import {
  ActionLink,
  IconTile,
  SubHeading,
  WsFieldLabel,
  WsMoneyInput,
  WsSummaryRow,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { formatMoney } from '@/lib/money'
import { shiftTotals, type MethodTotalsRow } from '@/rules/cashier'

/** The open shift: what came in, and the cash the cashier counts. */
export function CloseShiftCount({
  rows,
  corrections,
  expectedCash,
  hasPayments,
  handover,
  draftCount,
  waitingRequests,
  otherDevices,
  currency,
  submitting,
  onClose,
  onBackToCashier,
}: {
  rows: readonly MethodTotalsRow[]
  corrections: readonly (readonly [method: string, amount: number])[]
  expectedCash: number
  hasPayments: boolean
  /** Who gets the cash, inside a sentence; null when the hospital has none. */
  handover: string | null
  draftCount: number
  waitingRequests: number
  otherDevices: readonly string[]
  currency: string
  submitting: boolean
  onClose: (countedCash: number, note: string | null) => void
  onBackToCashier: () => void
}) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language
  const [digits, setDigits] = useState('')
  const [note, setNote] = useState('')
  const fmt = (value: number) => formatMoney(value, currency, lang, true)
  const plain = (value: number) => formatMoney(value, currency, lang, false)

  const counted = digits ? Number(digits) : null
  const difference = counted === null ? null : counted - expectedCash
  const noCash = counted === 0 && expectedCash === 0
  const totals = shiftTotals(rows)

  const notices: {
    key: string
    tone: 'warn' | 'main'
    title: string
    body: string
    review?: boolean
  }[] = []
  if (draftCount > 0) {
    notices.push({
      key: 'drafts',
      tone: 'warn',
      title: t('cashier:closeWs.draftBills', { count: draftCount }),
      body: t('cashier:closeWs.draftBillsBody'),
      review: true,
    })
  }
  if (waitingRequests > 0) {
    notices.push({
      key: 'mobile',
      tone: 'main',
      title: t('cashier:closeWs.mobilePending', { count: waitingRequests }),
      body: t('cashier:closeWs.mobilePendingBody'),
    })
  }
  if (otherDevices.length > 0) {
    notices.push({
      key: 'other',
      tone: 'main',
      title: t('cashier:closeWs.otherComputer', {
        devices: otherDevices.join(', '),
      }),
      body: t('cashier:closeWs.otherComputerBody'),
    })
  }

  const noticeBoxes =
    notices.length > 0 ? (
      <div className="grid gap-3 md:auto-cols-fr md:grid-flow-col">
        {notices.map((notice) => (
          <ToneArea key={notice.key} tone={notice.tone} compact>
            <WsText weight="bold" tone={notice.tone} className="block">
              {notice.title}
            </WsText>
            <WsText size="label" tone={notice.tone} className="block">
              {notice.body}
            </WsText>
            {notice.review ? (
              <ActionLink size="label" onClick={onBackToCashier}>
                {t('cashier:closeWs.reviewInCashier')}
              </ActionLink>
            ) : null}
          </ToneArea>
        ))}
      </div>
    ) : null

  const tableRows = (
    <>
      {rows.map((row) => (
        <WsTableRow key={row.method} roomy>
          <WsTableCell first>
            <div className="flex items-center gap-3">
              <IconTile
                name={row.method === 'cash' ? 'banknote' : 'smartphone'}
              />
              <WsText size="item" weight="bold">
                {paymentMethodLabel(t, row.method)}
              </WsText>
            </div>
          </WsTableCell>
          <WsTableCell align="right">
            <WsText size="item" numeric>
              {row.paymentCount ?? 0}
            </WsText>
          </WsTableCell>
          <WsTableCell align="right">
            <WsText size="item" numeric>
              {plain(row.received)}
            </WsText>
          </WsTableCell>
          <WsTableCell align="right">
            <WsText size="item" numeric>
              {plain(row.refunds)} ({row.refundCount ?? 0})
            </WsText>
          </WsTableCell>
          <WsTableCell align="right" last>
            <WsText size="item" weight="bold" numeric>
              {plain(row.expected)}
            </WsText>
          </WsTableCell>
        </WsTableRow>
      ))}
      <WsTableRow total roomy>
        <WsTableCell first>
          <WsText size="item" weight="bold" tone="main">
            {t('cashier:closeWs.totalNetCollections')}
          </WsText>
        </WsTableCell>
        <WsTableCell align="right">
          <WsText size="item" weight="bold" tone="main" numeric>
            {totals.paymentCount}
          </WsText>
        </WsTableCell>
        <WsTableCell align="right">
          <WsText size="item" weight="bold" tone="main" numeric>
            {plain(totals.received)}
          </WsText>
        </WsTableCell>
        <WsTableCell align="right">
          <WsText size="item" weight="bold" tone="main" numeric>
            {plain(totals.refunds)} ({totals.refundCount})
          </WsText>
        </WsTableCell>
        <WsTableCell align="right" last>
          <WsText size="sum" weight="bold" tone="main" numeric>
            {plain(totals.net)}
          </WsText>
        </WsTableCell>
      </WsTableRow>
    </>
  )

  return (
    <WorkspaceSplit
      left={
        <>
          <div className="flex flex-col gap-1.5">
            <SubHeading size="section">
              {t('cashier:closeWs.collectionsByMethod')}
            </SubHeading>
            <WsText tone="quiet">{t('cashier:closeWs.collectionsSub')}</WsText>
          </div>
          {hasPayments ? (
            <WsTable
              columns={[
                { key: 'method', label: t('cashier:columns.method') },
                {
                  key: 'payments',
                  label: t('cashier:closeDay.paymentsCount'),
                  align: 'right',
                },
                {
                  key: 'received',
                  label: t('cashier:columns.received'),
                  align: 'right',
                },
                {
                  key: 'refunds',
                  label: t('cashier:closeWs.refundsCountCol'),
                  align: 'right',
                },
                {
                  key: 'net',
                  label: t('cashier:closeWs.netCol', { currency }),
                  align: 'right',
                  share: 'quarter',
                },
              ]}
            >
              {tableRows}
            </WsTable>
          ) : (
            <ToneArea tone="main">
              <WsText weight="bold" tone="main" className="block">
                {t('cashier:closeWs.noNewPayments')}
              </WsText>
              <WsText tone="main">
                {t('cashier:closeWs.noNewPaymentsBody')}
              </WsText>
            </ToneArea>
          )}
          {corrections.length > 0 ? (
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <WsText tone="quiet">
                  {t('cashier:closeWs.correctionsEarlier')}
                </WsText>
                <WsText size="label" tone="quiet">
                  {t('cashier:closeWs.correctionsExcluded')}
                </WsText>
              </div>
              <div className="flex flex-col items-end gap-1">
                {corrections.map(([method, amount]) => (
                  <WsText key={method} weight="semibold" tone="quiet" numeric>
                    {paymentMethodLabel(t, method)} · {fmt(amount)}
                  </WsText>
                ))}
              </div>
            </div>
          ) : null}
          {noticeBoxes}
        </>
      }
      right={
        hasPayments ? (
          <>
            <SubHeading size="section">
              {t('cashier:closeWs.countCash')}
            </SubHeading>
            <div className="flex items-baseline justify-between gap-3">
              <WsText size="item" tone="quiet">
                {t('cashier:closeDay.expectedCashLabel')}
              </WsText>
              <WsText size="section" weight="bold" numeric>
                {fmt(expectedCash)}
              </WsText>
            </div>
            <div className="flex flex-col gap-2">
              <WsFieldLabel>
                {t('cashier:closeWs.actualCashCounted')}
              </WsFieldLabel>
              <WsMoneyInput
                ariaLabel={t('cashier:closeWs.actualCashCounted')}
                value={digits}
                suffix={currency}
                size="item"
                onChange={setDigits}
              />
              <WsText tone="quiet">{t('cashier:closeWs.excludeFloat')}</WsText>
            </div>

            {noCash ? (
              <ToneArea tone="ok" compact>
                <WsText weight="bold" tone="ok" className="block">
                  {t('cashier:closeWs.noCashToHandOver')}
                </WsText>
                <WsText tone="ok">{t('cashier:closeWs.noCashBody')}</WsText>
              </ToneArea>
            ) : difference !== null ? (
              <ToneArea tone={difference === 0 ? 'ok' : 'warn'} compact>
                <WsText
                  weight="bold"
                  tone={difference === 0 ? 'ok' : 'warn'}
                  className="block"
                >
                  {t(
                    difference === 0
                      ? 'cashier:closeWs.cashMatches'
                      : difference < 0
                        ? 'cashier:closeWs.cashShortage'
                        : 'cashier:closeWs.cashSurplus',
                  )}
                </WsText>
                <WsText
                  size="sum"
                  weight="bold"
                  tone={difference === 0 ? 'ok' : 'warn'}
                  numeric
                >
                  {difference === 0
                    ? t('cashier:closeWs.diffZero', { amount: fmt(0) })
                    : difference > 0
                      ? `+${fmt(difference)}`
                      : fmt(difference)}
                </WsText>
              </ToneArea>
            ) : null}

            <div className="flex flex-col gap-2">
              <WsFieldLabel>{t('cashier:closeDay.noteLabel')}</WsFieldLabel>
              <WsTextInput
                ariaLabel={t('cashier:closeDay.noteLabel')}
                placeholder={t('cashier:closeWs.noteForReceiver')}
                maxLength={500}
                value={note}
                onChange={setNote}
              />
            </div>

            <div className="flex flex-col gap-2">
              {handover && !noCash ? (
                difference !== null && difference !== 0 && counted !== null ? (
                  <WsText weight="semibold" tone="warn" numeric>
                    {t('cashier:closeWs.handoverAmount', {
                      amount: fmt(counted),
                    })}
                  </WsText>
                ) : (
                  <WsText tone="quiet">
                    {t('cashier:closeWs.handoverTo', { receiver: handover })}
                  </WsText>
                )
              ) : null}
              <Button
                type="button"
                variant="main"
                size="lg"
                disabled={counted === null}
                loading={submitting}
                onClick={() => {
                  if (counted !== null) onClose(counted, note.trim() || null)
                }}
                className="w-full"
              >
                {handover && !noCash
                  ? t('cashier:closeWs.closeAndInitiate')
                  : t('cashier:closeWs.closeAndPrint')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <SubHeading size="section">
              {t('cashier:closeWs.countCash')}
            </SubHeading>
            <WsSummaryRow
              label={t('cashier:closeDay.expectedCashLabel')}
              value={fmt(0)}
            />
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onBackToCashier}
              className="w-full"
            >
              {t('cashier:closeDay.backToCashier')}
            </Button>
          </>
        )
      }
    />
  )
}
