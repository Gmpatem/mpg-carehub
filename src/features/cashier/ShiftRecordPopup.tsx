import { useTranslation } from 'react-i18next'
import { Fold } from '@/components/shared/Fold'
import { Popup } from '@/components/shared/Popup'
import { Steps } from '@/components/shared/Steps'
import {
  SharedIcon,
  SubHeading,
  WsEmptyBox,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useClosingPayments, type CashierRecentClosingRow } from '@/db/cashier'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { exportReportToExcel } from '@/lib/exportExcel'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface ShiftRecordPopupProps {
  row: CashierRecentClosingRow | null
  hospitalCode: string
  clinicId: string
  hospitalName: string
  cashierName: string
  deviceLabel: string
  currency: string
  timeZone?: string | null
  onClose: () => void
  onPrint: () => void
}

export function ShiftRecordPopup({
  row,
  hospitalCode,
  clinicId,
  hospitalName,
  cashierName,
  deviceLabel,
  currency,
  timeZone,
  onClose,
  onPrint,
}: ShiftRecordPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const payments = useClosingPayments(
    hospitalCode,
    clinicId,
    row?.closing.id ?? null,
  )

  if (!row) return null

  const c = row.closing
  const expectedCash = c.expected_by_method?.cash ?? 0
  const diff = c.counted_cash - expectedCash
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
      `${formatDate(p.taken_at, lang, timeZone)} ${formatTime(p.taken_at, lang, timeZone)}`,
      p.receipt_number,
      p.patientLabel,
      paymentMethodLabel(t, p.method),
      p.kind,
      p.amount,
      p.reason ?? '',
    ])

    const periodLabel = formatDateTime(c.closed_at, lang, timeZone)
    void exportReportToExcel(`shift-${c.closed_at.slice(0, 10)}.xlsx`, [
      {
        sheetName: 'Summary',
        title: t('cashier:closeWs.shiftRecordTitle'),
        periodLabel,
        hospitalName,
        columns: [
          { header: 'Field', width: 26 },
          { header: 'Value', width: 26 },
        ],
        rows: summaryRows.map(([field, value]) => [
          String(field ?? ''),
          typeof value === 'number' ? value : String(value ?? ''),
        ]),
      },
      {
        sheetName: 'Payments',
        title: t('cashier:closeWs.paymentsInShift'),
        periodLabel,
        hospitalName,
        columns: [
          { header: t('cashier:columns.date'), width: 20 },
          { header: t('cashier:columns.receipt'), width: 16 },
          { header: t('cashier:columns.patient'), width: 26 },
          { header: t('cashier:columns.method'), width: 16 },
          { header: 'Kind', width: 14 },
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
      size="md"
      title={t('cashier:closeWs.shiftRecordTitle')}
      subtitle={`${cashierName} · ${deviceLabel} · ${formatDate(c.closed_at, lang, timeZone)}`}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <div className="flex items-center gap-2">
          <Button type="button" variant="other" size="sm" onClick={onPrint}>
            <SharedIcon name="printer" />
            <span>{t('cashier:closeWs.printShiftRecord')}</span>
          </Button>
          <Button type="button" variant="other" size="sm" onClick={handleExcel}>
            <span>{t('cashier:closeWs.excel')}</span>
          </Button>
        </div>
      }
      footer={
        <Button type="button" variant="main" onClick={onClose}>
          {t('cashier:closeWs.done')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Steps
          steps={[
            { label: t('cashier:closeWs.stepShiftClosed'), state: 'done' },
            {
              label: t('cashier:closeWs.stepCashHandover'),
              state: eff ? 'done' : 'current',
            },
            {
              label: t('cashier:closeWs.stepCashReceived'),
              state: eff ? 'done' : 'waiting',
            },
          ]}
        />

        <div className="flex flex-col gap-2">
          <SubHeading>{t('cashier:closeWs.closingReconciliation')}</SubHeading>
          <div className="flex items-center justify-between">
            <WsText tone="quiet">
              {t('cashier:closeDay.expectedCashLabel')}
            </WsText>
            <WsText weight="semibold" numeric>
              {fmt(expectedCash)}
            </WsText>
          </div>
          <div className="flex items-center justify-between">
            <WsText tone="quiet">{t('cashier:closeWs.colCashCounted')}</WsText>
            <WsText weight="semibold" numeric>
              {fmt(c.counted_cash)}
            </WsText>
          </div>
          <div className="flex items-center justify-between">
            <WsText tone="quiet">{t('cashier:closeWs.colCashDiff')}</WsText>
            <WsText weight="semibold" tone={diff === 0 ? 'ok' : 'warn'} numeric>
              {fmt(diff)}
            </WsText>
          </div>
          {c.note ? (
            <WsText size="label" tone="quiet">
              {c.note}
            </WsText>
          ) : null}
        </div>

        {eff ? (
          <div className="flex flex-col gap-2">
            <SubHeading>{t('cashier:closeWs.handoverReceipt')}</SubHeading>
            <div className="flex items-center justify-between">
              <WsText tone="quiet">{t('cashier:closeWs.colReceivedBy')}</WsText>
              <WsText weight="semibold">{row.receivedByName ?? '—'}</WsText>
            </div>
            <div className="flex items-center justify-between">
              <WsText tone="quiet">{t('cashier:closeWs.receivedAt')}</WsText>
              <WsText weight="semibold" numeric>
                {formatDateTime(eff.received_at, lang, timeZone)}
              </WsText>
            </div>
            <div className="flex items-center justify-between">
              <WsText tone="quiet">{t('cashier:closeWs.cashReceived')}</WsText>
              <WsText weight="semibold" numeric>
                {fmt(eff.amount_received)}
              </WsText>
            </div>
            <div className="flex items-center justify-between">
              <WsText tone="quiet">
                {t('cashier:closeWs.handoverDifference')}
              </WsText>
              <WsText
                weight="semibold"
                tone={eff.difference === 0 ? 'ok' : 'warn'}
                numeric
              >
                {fmt(eff.difference)}
              </WsText>
            </div>
            {eff.reason ? (
              <WsText size="label" tone="quiet">
                {eff.reason}
              </WsText>
            ) : null}
          </div>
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
                      <WsText size="label">{p.patientLabel}</WsText>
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
