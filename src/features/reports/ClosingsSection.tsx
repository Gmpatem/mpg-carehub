import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useClosingsReportData } from '@/db/reports'
import type { CashClosingRecord, ClinicRecord } from '@/db/types'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import type { ExcelSheetSpec } from '@/lib/exportExcel'
import { formatDateTime, formatTime } from '@/lib/format'
import { monthKeyFromDateKey, type NotClosedYetRow } from '@/rules/reports'

interface ClosingDetailRow {
  id: string
  label: string
  byMethod: Record<string, number>
}

export function ClosingsSection({
  hospitalCode,
  clinic,
  todayDateKey,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
}) {
  const { t, i18n } = useTranslation(['reports', 'cashier'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const [searchParams, setSearchParams] = useSearchParams()
  const { setExportSpec, setHeading } = useReportsLayoutContext()

  const defaultFrom = `${monthKeyFromDateKey(todayDateKey)}-01`
  const [fromDate, setFromDate] = useState(defaultFrom)
  const [toDate, setToDate] = useState(todayDateKey)
  const [diffOnly, setDiffOnly] = useState(searchParams.get('diff') === '1')
  const [selected, setSelected] = useState<CashClosingRecord | null>(null)
  const [printKey, setPrintKey] = useState<number | null>(null)

  const currency = clinic.currency
  const timeZone = clinic.time_zone
  const methods = useMemo(
    () => clinic.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic.payment_methods],
  )

  const { data, loading } = useClosingsReportData(
    hospitalCode,
    clinic,
    fromDate,
    toDate,
    diffOnly,
  )

  useEffect(() => {
    setHeading(t('reports:closings.title'))
  }, [setHeading, t])

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data) return null
    return {
      fileName: `closings-${fromDate}-${toDate}.xlsx`,
      sheets: [
        {
          sheetName: t('reports:closings.title'),
          title: t('reports:closings.title'),
          periodLabel: `${fromDate} – ${toDate}`,
          hospitalName: clinic.name,
          columns: [
            { header: t('reports:closings.colClosed'), width: 20 },
            { header: t('reports:closings.colCashier'), width: 24 },
            { header: t('reports:closings.colComputer'), width: 18 },
            {
              header: t('reports:closings.colExpected'),
              width: 16,
              format: '#,##0',
            },
            {
              header: t('reports:closings.colCounted'),
              width: 16,
              format: '#,##0',
            },
            {
              header: t('reports:closings.colDifference'),
              width: 16,
              format: '#,##0',
            },
            { header: t('reports:closings.colNote'), width: 28 },
          ],
          rows: data.closings.map((c) => [
            formatDateTime(c.closed_at, lang, timeZone),
            data.staffById.get(c.cashier_id)?.full_name ?? '',
            data.deviceById.get(c.device_id)?.label ?? '',
            c.expected_by_method.cash ?? 0,
            c.counted_cash,
            c.difference,
            c.note ?? '',
          ]),
        },
      ],
    }
  }, [data, clinic.name, fromDate, toDate, lang, t, timeZone])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const openColumns = useMemo<readonly DataTableColumn<NotClosedYetRow>[]>(
    () => [
      {
        key: 'cashier',
        header: t('reports:closings.colCashier'),
        render: (row) => (
          <BodyText weight="semibold">
            {data?.staffById.get(row.staffId)?.full_name ?? ''}
          </BodyText>
        ),
      },
      {
        key: 'device',
        header: t('reports:closings.colComputer'),
        render: (row) => data?.deviceById.get(row.deviceId)?.label ?? '',
      },
      {
        key: 'since',
        header: t('reports:closings.colSince'),
        render: (row) => formatDateTime(row.earliestTakenAt, lang, timeZone),
      },
      {
        key: 'lastSync',
        header: t('reports:closings.colLastSync'),
        render: (row) => {
          const seen = data?.deviceById.get(row.deviceId)?.last_seen
          return seen ? formatTime(seen, lang, timeZone) : '—'
        },
      },
      {
        key: 'expected',
        header: t('reports:closings.colCashExpected'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money
              amount={row.expectedCash}
              currency={currency}
              locale={lang}
            />
          </BodyText>
        ),
      },
    ],
    [currency, data, lang, t, timeZone],
  )

  const closedColumns = useMemo<readonly DataTableColumn<CashClosingRecord>[]>(
    () => [
      {
        key: 'closed',
        header: t('reports:closings.colClosed'),
        render: (row) => (
          <Button type="button" variant="link" onClick={() => setSelected(row)}>
            {formatDateTime(row.closed_at, lang, timeZone)}
          </Button>
        ),
      },
      {
        key: 'cashier',
        header: t('reports:closings.colCashier'),
        render: (row) => data?.staffById.get(row.cashier_id)?.full_name ?? '',
      },
      {
        key: 'device',
        header: t('reports:closings.colComputer'),
        render: (row) => data?.deviceById.get(row.device_id)?.label ?? '',
      },
      {
        key: 'expected',
        header: t('reports:closings.colExpected'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.expected_by_method.cash ?? 0}
            currency={currency}
            locale={lang}
          />
        ),
      },
      {
        key: 'counted',
        header: t('reports:closings.colCounted'),
        align: 'right',
        render: (row) => (
          <Money amount={row.counted_cash} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'diff',
        header: t('reports:closings.colDifference'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            {row.difference > 0 ? '+' : ''}
            <Money amount={row.difference} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
      {
        key: 'note',
        header: t('reports:closings.colNote'),
        render: (row) => row.note ?? '',
      },
    ],
    [currency, data, lang, t, timeZone],
  )

  const detailColumns = useMemo<readonly DataTableColumn<ClosingDetailRow>[]>(
    () => [
      {
        key: 'label',
        header: t('reports:closings.colMoney'),
        render: (row) => <BodyText weight="semibold">{row.label}</BodyText>,
      },
      ...methods.map((m): DataTableColumn<ClosingDetailRow> => ({
        key: m,
        header: paymentMethodLabel(t, m),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.byMethod[m] ?? 0}
            currency={currency}
            locale={lang}
          />
        ),
      })),
    ],
    [currency, lang, methods, t],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const selectedCorrections = Object.entries(
    selected?.corrections_by_method ?? {},
  )

  return (
    <>
      <div className="flex flex-col gap-4">
        <SectionCard title={t('reports:closings.notClosedYet')}>
          {data.notClosedYet.length === 0 ? (
            <HelpText>{t('reports:closings.noneOpen')}</HelpText>
          ) : (
            <div className="flex flex-col gap-2">
              <DataTable columns={openColumns} rows={data.notClosedYet} />
              <HelpText>{t('reports:closings.notClosedHelp')}</HelpText>
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('reports:closings.closedHeading')}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Choice<'all' | 'diff'>
                ariaLabel={t('reports:closings.closedHeading')}
                options={[
                  { value: 'all', label: t('reports:closings.filterAll') },
                  {
                    value: 'diff',
                    label: t('reports:closings.filterDiff', {
                      count: data.diffCount,
                    }),
                  },
                ]}
                value={diffOnly ? 'diff' : 'all'}
                onChange={(v) => {
                  const isDiff = v === 'diff'
                  setDiffOnly(isDiff)
                  setSearchParams(isDiff ? { diff: '1' } : {})
                }}
              />
              <Field
                label={t('reports:closings.from')}
                type="date"
                value={fromDate}
                onChange={(val) => {
                  if (val) setFromDate(val)
                }}
              />
              <Field
                label={t('reports:closings.to')}
                type="date"
                value={toDate}
                onChange={(val) => {
                  if (val) setToDate(val)
                }}
              />
            </div>

            {data.closings.length === 0 ? (
              <EmptyState
                title={t('reports:closings.emptyTitle')}
                body={t('reports:closings.emptyBody')}
              />
            ) : (
              <DataTable columns={closedColumns} rows={data.closings} />
            )}
          </div>
        </SectionCard>
      </div>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <DialogContent>
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('reports:closings.detailTitle', {
                    name:
                      data.staffById.get(selected.cashier_id)?.full_name ?? '',
                  })}
                </DialogTitle>
                <DialogDescription>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>
                      {formatDateTime(selected.closed_at, lang, timeZone)},{' '}
                      {data.deviceById.get(selected.device_id)?.label ?? ''}
                    </span>
                    <Status
                      tone="info"
                      label={t('reports:closings.copyBadge')}
                    />
                  </span>
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <DataTable
                  columns={detailColumns}
                  rows={[
                    {
                      id: 'expected',
                      label: t('reports:closings.expectedRow'),
                      byMethod: selected.expected_by_method,
                    },
                    ...(selectedCorrections.length > 0
                      ? [
                          {
                            id: 'corrections',
                            label: t('reports:closings.correctionsEarlier'),
                            byMethod: selected.corrections_by_method,
                          },
                        ]
                      : []),
                  ]}
                />
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <BodyText>{t('reports:closings.cashExpected')}</BodyText>
                    <Money
                      amount={selected.expected_by_method.cash ?? 0}
                      currency={currency}
                      locale={lang}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <BodyText>{t('reports:closings.cashCounted')}</BodyText>
                    <Money
                      amount={selected.counted_cash}
                      currency={currency}
                      locale={lang}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <BodyText weight="bold">
                      {t('reports:closings.difference')}
                    </BodyText>
                    <BodyText weight="bold" numeric>
                      {selected.difference > 0 ? '+' : ''}
                      <Money
                        amount={selected.difference}
                        currency={currency}
                        locale={lang}
                      />
                    </BodyText>
                  </div>
                  {selected.note ? (
                    <div className="flex items-center justify-between">
                      <BodyText>{t('reports:closings.note')}</BodyText>
                      <BodyText>{selected.note}</BodyText>
                    </div>
                  ) : null}
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setPrintKey(Date.now())}
                >
                  {t('reports:closings.printAgain')}
                </Button>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setSelected(null)}
                >
                  {t('reports:closings.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <PrintPortal triggerKey={printKey} onAfterPrint={() => setPrintKey(null)}>
        {selected ? (
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
              isCopy: true,
            }}
            title={t('cashier:paper.closingTitle')}
            isClosingSummary
            dateLabel={formatDateTime(selected.closed_at, lang, timeZone)}
            cashierName={
              data.staffById.get(selected.cashier_id)?.full_name ?? ''
            }
            computerLabel={data.deviceById.get(selected.device_id)?.label ?? ''}
            currency={currency}
            closingRows={methods.map((m) => ({
              methodLabel: paymentMethodLabel(t, m),
              received: selected.expected_by_method[m] ?? 0,
              refunds: 0,
              expected: selected.expected_by_method[m] ?? 0,
            }))}
            correctionsRows={selectedCorrections.map(([method, amount]) => ({
              methodLabel: paymentMethodLabel(t, method),
              amount,
            }))}
            expectedCash={selected.expected_by_method.cash ?? 0}
            countedCash={selected.counted_cash}
            difference={selected.difference}
            note={selected.note}
          />
        ) : null}
      </PrintPortal>
    </>
  )
}
