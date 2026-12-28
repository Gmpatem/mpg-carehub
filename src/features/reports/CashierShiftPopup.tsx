import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/shared/DataTable'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Popup } from '@/components/shared/Popup'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { useCashRecordData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { isClosingWaitingHandover } from '@/rules/reports'
import { closedShiftRows } from '@/rules/cashier'

export function CashierShiftPopup({
  hospitalCode,
  clinic,
  closingId,
  canReceive,
  onClose,
  onReceive,
  onCorrect,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  closingId: string
  canReceive: boolean
  onClose: () => void
  onReceive: () => void
  onCorrect: () => void
}) {
  const { t, i18n } = useTranslation(['reports', 'cashier', 'common'])
  const data = useCashRecordData(hospitalCode, closingId)
  const [printKey, setPrintKey] = useState<number | null>(null)
  if (!data) return null
  const { closing, payments, effective } = data
  const awaiting = isClosingWaitingHandover(closing, clinic, [])
  const lang = i18n.language
  const money = (value: number) =>
    formatMoney(value, clinic.currency, lang, true)
  const rows = closedShiftRows(
    closing.expected_by_method,
    payments,
    clinic.payment_methods,
  )
  return (
    <>
      <Popup
        open
        size="report"
        title={t('reports:closings.detailTitle', { name: data.cashierName })}
        subtitle={`${data.computerLabel} · ${formatDateTime(closing.closed_at, lang, clinic.time_zone)} · ${formatTime(data.periodFrom, lang, clinic.time_zone)}–${formatTime(closing.closed_at, lang, clinic.time_zone)}`}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        footerStart={
          <HelpText>
            {effective
              ? t('reports:closings.receivedByShort', {
                  name: data.receiverName,
                  when: formatDateTime(
                    effective.received_at,
                    lang,
                    clinic.time_zone,
                  ),
                  amount: money(effective.amount_received),
                })
              : t(
                  awaiting
                    ? 'reports:closings.waitingHandover'
                    : 'reports:office.closed',
                )}
          </HelpText>
        }
        footer={
          <>
            <Button variant="other" onClick={() => setPrintKey(Date.now())}>
              {t('reports:office.printReport')}
            </Button>
            {canReceive && awaiting ? (
              <Button
                variant="main"
                onClick={effective ? onCorrect : onReceive}
              >
                {t(
                  effective
                    ? 'reports:closings.receiveCorrectTitle'
                    : 'reports:closings.receiveCash',
                )}
              </Button>
            ) : (
              <Button variant="main" onClick={onClose}>
                {t('common:actions.close')}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <OfficeFigures
            items={[
              {
                id: 'expected',
                label: t('reports:closings.cashExpected'),
                value: money(closing.expected_by_method.cash ?? 0),
              },
              {
                id: 'counted',
                label: t('reports:closings.cashCounted'),
                value: money(closing.counted_cash),
              },
              {
                id: 'difference',
                label: t('reports:closings.difference'),
                value: money(closing.difference),
              },
            ]}
          />
          <OfficeSection title={t('reports:office.paymentSummary')}>
            <DataTable
              office
              rows={rows.map((row) => ({ ...row, id: row.method }))}
              columns={[
                {
                  key: 'method',
                  header: t('cashier:columns.method'),
                  render: (row) => paymentMethodLabel(t, row.method),
                },
                {
                  key: 'count',
                  header: t('reports:closings.paymentsCount'),
                  render: (row) => row.paymentCount,
                },
                {
                  key: 'received',
                  header: t('cashier:columns.received'),
                  align: 'right',
                  render: (row) => money(row.received),
                },
                {
                  key: 'refunds',
                  header: t('cashier:columns.refunds'),
                  align: 'right',
                  render: (row) => money(row.refunds),
                },
                {
                  key: 'expected',
                  header: t('cashier:columns.expected'),
                  align: 'right',
                  render: (row) => money(row.expected),
                },
              ]}
              footer={t('reports:closings.mobileMoneyInfo')}
            />
          </OfficeSection>
          {closing.note ? <BodyText>{closing.note}</BodyText> : null}
          {Object.values(closing.corrections_by_method).some(
            (value) => value !== 0,
          ) ? (
            <OfficeNote>
              {t('reports:closings.correctionsEarlier')}:{' '}
              {Object.entries(closing.corrections_by_method)
                .map(
                  ([method, amount]) =>
                    `${paymentMethodLabel(t, method)} ${money(amount)}`,
                )
                .join(' · ')}
            </OfficeNote>
          ) : null}
          <OfficeSection title={t('reports:closings.transactionsTitle')}>
            <DataTable
              office
              rows={payments}
              pageSize={20}
              showMoreLabel={t('reports:live.showMore')}
              columns={[
                {
                  key: 'time',
                  header: t('reports:closings.colTime'),
                  render: (row) =>
                    formatTime(row.created_at, lang, clinic.time_zone),
                },
                {
                  key: 'receipt',
                  header: t('reports:closings.colReceipt'),
                  render: (row) => row.receipt_number,
                },
                {
                  key: 'method',
                  header: t('cashier:columns.method'),
                  render: (row) => paymentMethodLabel(t, row.method),
                },
                {
                  key: 'amount',
                  header: t('reports:closings.colAmount'),
                  align: 'right',
                  render: (row) => money(row.amount),
                },
              ]}
            />
          </OfficeSection>
          {data.handovers.length > 0 ? (
            <OfficeSection title={t('reports:office.handoverHistory')}>
              <DataTable
                office
                rows={data.handovers}
                columns={[
                  {
                    key: 'when',
                    header: t('reports:closings.receivedAtLabel'),
                    render: (row) =>
                      formatDateTime(row.received_at, lang, clinic.time_zone),
                  },
                  {
                    key: 'receiver',
                    header: t('reports:closings.receivedByLabel'),
                    render: (row) =>
                      data.receiverNames.get(row.received_by) ?? '\u2014',
                  },
                  {
                    key: 'amount',
                    header: t('reports:closings.colAmount'),
                    render: (row) => money(row.amount_received),
                  },
                  {
                    key: 'reason',
                    header: t('reports:closings.reasonLabel'),
                    render: (row) => row.reason ?? '—',
                  },
                  {
                    key: 'remark',
                    header: t('reports:closings.colRemark'),
                    render: (row) => row.remark ?? '—',
                  },
                ]}
              />
            </OfficeSection>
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
              isCopy: true,
            }}
            title={t('reports:office.printReport')}
            isClosingSummary
            dateLabel={formatDateTime(
              closing.closed_at,
              lang,
              clinic.time_zone,
            )}
            cashierName={data.cashierName}
            periodLabel={`${formatTime(data.periodFrom, lang, clinic.time_zone)}–${formatTime(closing.closed_at, lang, clinic.time_zone)}`}
            computerLabel={data.computerLabel}
            currency={clinic.currency}
            closingRows={rows.map((row) => ({
              methodLabel: paymentMethodLabel(t, row.method),
              received: row.received,
              refunds: row.refunds,
              expected: row.expected,
            }))}
            expectedCash={closing.expected_by_method.cash ?? 0}
            countedCash={closing.counted_cash}
            difference={closing.difference}
            note={closing.note}
            showHandoverLines
            receivedAtLabel={
              effective
                ? formatDateTime(effective.received_at, lang, clinic.time_zone)
                : null
            }
            receivedByName={data.receiverName}
            receivedAmount={effective?.amount_received}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
