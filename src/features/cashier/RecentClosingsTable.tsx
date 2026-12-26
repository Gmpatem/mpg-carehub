import { useTranslation } from 'react-i18next'
import { Status } from '@/components/shared/Status'
import {
  RowArrow,
  SubHeading,
  WsEmptyBox,
  WsRowButton,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { CashierRecentClosingRow } from '@/db/cashier'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { isNoCashClosing } from '@/rules/reports'

export function RecentClosingsTable({
  rows,
  currency,
  timeZone,
  onOpen,
}: {
  rows: readonly CashierRecentClosingRow[]
  currency: string
  timeZone: string | null
  onOpen: (closingId: string) => void
}) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language
  const fmt = (value: number) => formatMoney(value, currency, lang, true)

  const statusOf = (row: CashierRecentClosingRow) => {
    if (row.effectiveHandover) {
      return <Status tone="ok" label={t('cashier:closeDay.receivedState')} />
    }
    if (isNoCashClosing(row.closing)) {
      return (
        <Status tone="disabled" label={t('cashier:closeWs.noCashToHandOver')} />
      )
    }
    return row.waitingHandover ? (
      <Status tone="warn" label={t('cashier:closeWs.awaitingHandover')} />
    ) : (
      <WsText tone="quiet">{'—'}</WsText>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <SubHeading size="section">
          {t('cashier:closeWs.recentClosings')}
        </SubHeading>
        <WsText tone="quiet">{t('cashier:closeWs.yourShifts')}</WsText>
      </div>
      {rows.length === 0 ? (
        <WsEmptyBox>{t('cashier:closeDay.noPreviousClosing')}</WsEmptyBox>
      ) : (
        <WsTable
          columns={[
            {
              key: 'closed',
              label: t('cashier:closeWs.colClosed'),
              share: 'quarter',
            },
            { key: 'computer', label: t('cashier:closeWs.colComputer') },
            {
              key: 'counted',
              label: t('cashier:closeWs.colCashCounted'),
              align: 'right',
            },
            {
              key: 'diff',
              label: t('cashier:closeWs.colCashDiff'),
              align: 'right',
            },
            {
              key: 'status',
              label: t('cashier:closeWs.colHandoverStatus'),
              share: 'quarter',
              inset: true,
            },
            { key: 'receivedBy', label: t('cashier:closeWs.colReceivedBy') },
            { key: 'open', label: '', share: 'cross' },
          ]}
        >
          {rows.map((row) => {
            const open = () => onOpen(row.id)
            const diff = row.closing.difference
            return (
              <WsTableRow key={row.id} roomy onClick={open}>
                <WsTableCell first>
                  <WsRowButton onClick={open}>
                    <WsText weight="bold" numeric>
                      {formatDayMonthYear(
                        row.closing.closed_at,
                        lang,
                        timeZone,
                      )}{' '}
                      · {formatTime(row.closing.closed_at, lang, timeZone)}
                    </WsText>
                  </WsRowButton>
                </WsTableCell>
                <WsTableCell>
                  <WsText tone="quiet">{row.deviceLabel || '—'}</WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText weight="bold" numeric>
                    {fmt(row.closing.counted_cash)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText
                    weight={diff === 0 ? 'medium' : 'bold'}
                    tone={diff === 0 ? 'quiet' : 'warn'}
                    numeric
                  >
                    {fmt(diff)}
                  </WsText>
                </WsTableCell>
                <WsTableCell inset>{statusOf(row)}</WsTableCell>
                <WsTableCell>
                  <WsText>{row.receivedByName ?? '—'}</WsText>
                </WsTableCell>
                <WsTableCell align="right" last>
                  <RowArrow />
                </WsTableCell>
              </WsTableRow>
            )
          })}
        </WsTable>
      )}
    </div>
  )
}
