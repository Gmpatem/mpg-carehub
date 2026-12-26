import { useTranslation } from 'react-i18next'
import { Fold } from '@/components/shared/Fold'
import { Popup } from '@/components/shared/Popup'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import {
  SharedIcon,
  SubHeading,
  WsEmptyBox,
  WsRule,
  WsSummaryRow,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  useClosingPayments,
  type CashierRecentClosingRow,
  type ClosingPaymentLine,
} from '@/db/cashier'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { expectedCashOf, shiftSteps } from '@/features/cashier/closeShift'
import { exportReportToExcel } from '@/lib/exportExcel'
import { formatDateTime, formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { isNoCashClosing } from '@/rules/reports'

export interface ShiftRecordPopupProps {
  row: CashierRecentClosingRow
  hospitalCode: string
  clinicId: string
  hospitalName: string
  cashierName: string
  handoverEnabled: boolean
  currency: string
  timeZone?: string | null
  onClose: () => void
  onPrint: (payments: readonly ClosingPaymentLine[]) => void
}

export function ShiftRecordPopup({
  row,
  hospitalCode,
  clinicId,
  hospitalName,
  cashierName,
  handoverEnabled,
  currency,
  timeZone,
  onClose,
  onPrint,
}: ShiftRecordPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const loaded = useClosingPayments(hospitalCode, clinicId, row.closing.id)
  const payments = loaded ?? []
  const deviceLabel = row.deviceLabel

  const c = row.closing
  const expectedCash = expectedCashOf(row)
  const diff = c.difference
  const nameOf = (p: ClosingPaymentLine) =>
    p.patientLabel || t('cashier:status.walk_in')
  const dayTime = (iso: string) =>
    `${formatDayMonthYear(iso, lang, timeZone)} · ${formatTime(iso, lang, timeZone)}`
  const eff = row.effectiveHandover
  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const handleExcel = () => {
    const summaryRows = [
      [t('cashier:paper.cashier'), cashierName],
      [t('cashier:closeWs.colComputer'), deviceLabel],
      [
        t('cashier:closeWs.colClosed'),
        formatDateTime(c.closed_at, lang, timeZone),
      ],
      [t('cashier:closeDay.expectedCashLabel'), expectedCash],
      [t('cashier:closeWs.colCashCounted'), c.counted_cash],
      [t('cashier:closeWs.colCashDiff'), diff],
      [t('cashier:closeDay.noteLabel'), c.note ?? ''],
      [t('cashier:closeWs.colReceivedBy'), row.receivedByName ?? ''],
      [
        t('cashier:closeWs.receivedAt'),
        eff ? formatDateTime(eff.received_at, lang, timeZone) : '',
      ],
      [t('cashier:closeWs.cashReceived'), eff ? eff.amount_received : ''],
      [t('cashier:closeWs.handoverDifference'), eff ? eff.difference : ''],
      [t('cashier:paper.reason'), eff?.reason ?? ''],
    ]

    const paymentRows = payments.map((p) => [
      formatDateTime(p.taken_at, lang, timeZone),
      p.receipt_number,
      nameOf(p),
      paymentMethodLabel(t, p.method),
      t(`cashier:closeWs.kinds.${p.kind}`),
      p.amount,
      p.reason ?? '',
    ])

    const periodLabel = formatDateTime(c.closed_at, lang, timeZone)
    void exportReportToExcel(`shift-${c.closed_at.slice(0, 10)}.xlsx`, [
      {
        sheetName: t('cashier:closeWs.excelSummary'),
        title: t('cashier:closeWs.shiftRecordTitle'),
        periodLabel,
        hospitalName,
        columns: [
          { header: t('cashier:closeWs.excelField'), width: 26 },
          { header: t('cashier:closeWs.excelValue'), width: 26 },
        ],
        rows: summaryRows.map(([field, value]) => [
          String(field ?? ''),
          typeof value === 'number' ? value : String(value ?? ''),
        ]),
      },
      {
        sheetName: t('cashier:closeWs.excelPayments'),
        title: t('cashier:closeWs.paymentsInShift'),
        periodLabel,
        hospitalName,
        columns: [
          { header: t('cashier:columns.date'), width: 20 },
          { header: t('cashier:columns.receipt'), width: 16 },
          { header: t('cashier:columns.patient'), width: 26 },
          { header: t('cashier:columns.method'), width: 16 },
          { header: t('cashier:closeWs.excelKind'), width: 14 },
          { header: t('cashier:columns.amount'), width: 16, format: '#,##0' },
          { header: t('cashier:paper.reason'), width: 28 },
        ],
        rows: paymentRows.map(
          ([date, receipt, patient, method, kind, amount, reason]) => [
            String(date),
            String(receipt),
            String(patient),
            String(method),
            String(kind),
            Number(amount),
            String(reason),
          ],
        ),
      },
    ])
  }

  return (
    <Popup
      open
      size="record"
      title={t('cashier:closeWs.shiftRecordTitle')}
      subtitle={[
        cashierName,
        deviceLabel,
        formatDayMonthYear(c.closed_at, lang, timeZone),
      ]
        .filter(Boolean)
        .join(' · ')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <>
          <Button
            type="button"
            variant="other"
            disabled={!loaded}
            onClick={() => onPrint(payments)}
          >
            <SharedIcon name="printer" />
            <span>{t('cashier:closeWs.printShiftRecord')}</span>
          </Button>
          <Button
            type="button"
            variant="other"
            disabled={!loaded}
            onClick={handleExcel}
          >
            {t('cashier:closeWs.excel')}
          </Button>
        </>
      }
      footer={
        <Button type="button" variant="main" onClick={onClose}>
          {t('cashier:closeWs.done')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {eff || (handoverEnabled && !isNoCashClosing(c)) ? (
          <>
            <ShiftSteps steps={shiftSteps(t, Boolean(eff))} />
            <WsRule />
          </>
        ) : null}

        <SubHeading>{t('cashier:closeWs.closingReconciliation')}</SubHeading>
        <WsSummaryRow
          label={t('cashier:closeDay.expectedCashLabel')}
          value={fmt(expectedCash)}
        />
        <WsSummaryRow
          label={t('cashier:closeWs.colCashCounted')}
          value={fmt(c.counted_cash)}
        />
        <WsSummaryRow
          label={t('cashier:closeWs.colCashDiff')}
          value={fmt(diff)}
          tone={diff === 0 ? 'ok' : 'warn'}
        />
        {c.note ? <WsText tone="quiet">{c.note}</WsText> : null}

        {eff ? (
          <>
            <WsRule />
            <SubHeading>{t('cashier:closeWs.handoverReceipt')}</SubHeading>
            <WsSummaryRow
              label={t('cashier:closeWs.colReceivedBy')}
              value={row.receivedByName ?? '—'}
            />
            <WsSummaryRow
              label={t('cashier:closeWs.receivedAt')}
              value={dayTime(eff.received_at)}
            />
            <WsSummaryRow
              label={t('cashier:closeWs.cashReceived')}
              value={fmt(eff.amount_received)}
            />
            <WsSummaryRow
              label={t('cashier:closeWs.handoverDifference')}
              value={fmt(eff.difference)}
              tone={eff.difference === 0 ? 'ok' : 'warn'}
            />
            {eff.reason ? <WsText tone="quiet">{eff.reason}</WsText> : null}
          </>
        ) : null}

        <Fold
          title={t('cashier:closeWs.paymentsInShift')}
          summary={String(payments.length)}
        >
          {payments.length === 0 ? (
            <WsEmptyBox>{t('cashier:closeWs.noPaymentsInShift')}</WsEmptyBox>
          ) : (
            <WsTable
              columns={[
                { key: 'time', label: t('cashier:columns.date') },
                { key: 'receipt', label: t('cashier:columns.receipt') },
                { key: 'patient', label: t('cashier:columns.patient') },
                { key: 'method', label: t('cashier:columns.method') },
                {
                  key: 'amount',
                  label: t('cashier:columns.amount'),
                  align: 'right',
                },
              ]}
            >
              {payments.map((p) => (
                <WsTableRow key={p.id}>
                  <WsTableCell first>
                    <WsText size="label" tone="quiet" numeric>
                      {formatTime(p.taken_at, lang, timeZone)}
                    </WsText>
                  </WsTableCell>
                  <WsTableCell>
                    <WsText size="label" weight="semibold" numeric>
                      {p.receipt_number}
                    </WsText>
                  </WsTableCell>
                  <WsTableCell>
                    <div className="flex flex-col">
                      <WsText size="label">{nameOf(p)}</WsText>
                      {p.reason ? (
                        <WsText size="label" tone="quiet">
                          {p.reason}
                        </WsText>
                      ) : null}
                    </div>
                  </WsTableCell>
                  <WsTableCell>
                    <WsText size="label">
                      {paymentMethodLabel(t, p.method)}
                    </WsText>
                  </WsTableCell>
                  <WsTableCell align="right" last>
                    <WsText
                      size="label"
                      weight="semibold"
                      tone={p.amount < 0 ? 'warn' : 'ink'}
                      numeric
                    >
                      {fmtPlain(p.amount)}
                    </WsText>
                  </WsTableCell>
                </WsTableRow>
              ))}
            </WsTable>
          )}
        </Fold>
      </div>
    </Popup>
  )
}
