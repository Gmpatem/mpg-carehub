import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { ValueBars } from '@/components/shared/ValueBars'
import { formatMoney } from '@/lib/money'
import { Money } from '@/components/shared/Money'
import { OfficeSection as SectionCard } from '@/components/shared/OfficeSection'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  formatDayHeadingLabel,
  formatMonthHeadingLabel,
  formatShortDayLabel,
  useMoneyReportData,
} from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import type { ExcelSheetSpec } from '@/lib/exportExcel'
import { formatDate, formatTime } from '@/lib/format'
import {
  monthKeyFromDateKey,
  shiftDateKey,
  shiftMonthKey,
  type CashierMoneyRow,
  type DayMoneyReport,
  type RefundReportRow,
} from '@/rules/reports'

interface CashierTableRow extends CashierMoneyRow {
  id: string
  label: string
  isTotal?: boolean
}

export function MoneySection({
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

  const mode = searchParams.get('mode') === 'month' ? 'month' : 'day'
  const dateParam = searchParams.get('date') ?? todayDateKey
  const anchorDateKey = /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
    ? dateParam
    : /^\d{4}-\d{2}$/.test(dateParam)
      ? `${dateParam}-01`
      : todayDateKey
  const monthKey = monthKeyFromDateKey(anchorDateKey)
  const currency = clinic.currency
  const timeZone = clinic.time_zone
  const methods = useMemo(
    () => clinic.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic.payment_methods],
  )

  const { data, loading } = useMoneyReportData(
    hospitalCode,
    clinic,
    mode,
    anchorDateKey,
  )

  const headingLabel =
    mode === 'day'
      ? t('reports:money.dayTitle', {
          day: formatDayHeadingLabel(anchorDateKey, lang),
        })
      : t('reports:money.monthTitle', {
          month: formatMonthHeadingLabel(monthKey, lang),
        })

  useEffect(() => {
    setHeading(t('common:menu.dayReports'))
  }, [setHeading, t])

  const activeTotals = mode === 'day' ? data?.dayReport : data?.monthReport

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data || !activeTotals) return null
    const periodLabel =
      mode === 'day'
        ? formatDayHeadingLabel(anchorDateKey, lang)
        : formatMonthHeadingLabel(monthKey, lang)
    const sheets: ExcelSheetSpec[] = [
      {
        sheetName:
          mode === 'day'
            ? t('reports:money.sheetDay')
            : t('reports:money.sheetMonth'),
        title: headingLabel,
        periodLabel,
        hospitalName: clinic.name,
        columns: [
          { header: t('reports:money.colCashier'), width: 26 },
          ...methods.map((m) => ({
            header: paymentMethodLabel(t, m),
            width: 16,
            format: '#,##0',
          })),
          { header: t('reports:money.colTotal'), width: 16, format: '#,##0' },
        ],
        rows: [
          ...activeTotals.byCashier.map((row) => [
            data.staffNameById.get(row.staffId) ?? row.staffId,
            ...methods.map((m) => row.byMethod[m] ?? 0),
            row.total,
          ]),
          [
            t('reports:money.colTotal'),
            ...methods.map((m) => activeTotals.receivedByMethod[m] ?? 0),
            activeTotals.received,
          ],
        ],
      },
      {
        sheetName: t('reports:money.billedByType'),
        title: t('reports:money.billedByType'),
        periodLabel,
        hospitalName: clinic.name,
        columns: [
          { header: t('reports:money.colType'), width: 24 },
          { header: t('reports:money.colAmount'), width: 18, format: '#,##0' },
        ],
        rows: activeTotals.billedByType.map((bt) => [
          t(`reports:money.types.${bt.bucket}`),
          bt.amount,
        ]),
      },
    ]

    if (mode === 'month' && data.monthReport) {
      sheets.push({
        sheetName: t('reports:money.dayByDay'),
        title: t('reports:money.dayByDay'),
        periodLabel,
        hospitalName: clinic.name,
        columns: [
          {
            header: t('reports:money.colDay'),
            width: 14,
            format: 'dd/mm/yyyy',
          },
          { header: t('reports:money.colBilled'), width: 16, format: '#,##0' },
          ...methods.map((m) => ({
            header: paymentMethodLabel(t, m),
            width: 15,
            format: '#,##0',
          })),
          {
            header: t('reports:money.colReceived'),
            width: 16,
            format: '#,##0',
          },
        ],
        rows: data.monthReport.days
          .filter((d) => d.dayKey <= todayDateKey)
          .map((d) => [
            new Date(`${d.dayKey}T12:00:00Z`),
            d.billed,
            ...methods.map((m) => d.receivedByMethod[m] ?? 0),
            d.received,
          ]),
      })
    }

    return {
      fileName: `money-${mode === 'day' ? anchorDateKey : monthKey}.xlsx`,
      sheets,
    }
  }, [
    data,
    activeTotals,
    mode,
    anchorDateKey,
    monthKey,
    headingLabel,
    clinic.name,
    todayDateKey,
    methods,
    lang,
    t,
  ])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const cashierRows = useMemo<CashierTableRow[]>(() => {
    if (!data || !activeTotals) return []
    const rows: CashierTableRow[] = activeTotals.byCashier.map((r) => ({
      ...r,
      id: r.staffId,
      label: data.staffNameById.get(r.staffId) ?? r.staffId,
    }))
    if (rows.length > 0) {
      rows.push({
        id: '__total__',
        staffId: '__total__',
        label: t('reports:money.colTotal'),
        byMethod: activeTotals.receivedByMethod,
        total: activeTotals.received,
        isTotal: true,
      })
    }
    return rows
  }, [activeTotals, data, t])

  const cashierColumns = useMemo<readonly DataTableColumn<CashierTableRow>[]>(
    () => [
      {
        key: 'cashier',
        header: t('reports:money.colCashier'),
        render: (row) => (
          <BodyText weight={row.isTotal ? 'bold' : 'semibold'}>
            {row.label}
          </BodyText>
        ),
      },
      ...methods.map((m): DataTableColumn<CashierTableRow> => ({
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
      {
        key: 'total',
        header: t('reports:money.colTotal'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money amount={row.total} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
    ],
    [currency, lang, methods, t],
  )

  const dayByDayColumns = useMemo<
    readonly DataTableColumn<DayMoneyReport & { id: string }>[]
  >(
    () => [
      {
        key: 'day',
        header: t('reports:money.colDay'),
        render: (row) => (
          <Button
            type="button"
            variant="link"
            onClick={() => setSearchParams({ mode: 'day', date: row.dayKey })}
          >
            {formatShortDayLabel(row.dayKey, lang)}
          </Button>
        ),
      },
      {
        key: 'billed',
        header: t('reports:money.colBilled'),
        align: 'right',
        render: (row) => (
          <Money amount={row.billed} currency={currency} locale={lang} />
        ),
      },
      ...methods.map((m): DataTableColumn<DayMoneyReport & { id: string }> => ({
        key: m,
        header: paymentMethodLabel(t, m),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.receivedByMethod[m] ?? 0}
            currency={currency}
            locale={lang}
          />
        ),
      })),
      {
        key: 'received',
        header: t('reports:money.colReceived'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money amount={row.received} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
    ],
    [currency, lang, methods, setSearchParams, t],
  )

  const refundColumns = useMemo<readonly DataTableColumn<RefundReportRow>[]>(
    () => [
      {
        key: 'when',
        header:
          mode === 'day'
            ? t('reports:money.colTime')
            : t('reports:money.colDay'),
        render: (row) =>
          mode === 'day'
            ? formatTime(row.taken_at, lang, timeZone)
            : formatDate(row.taken_at, lang, timeZone),
      },
      {
        key: 'patient',
        header: t('reports:money.colPatient'),
        render: (row) => {
          const meta = data?.visitMetaById.get(row.visit_id)
          return (
            <div className="flex flex-col">
              <BodyText weight="semibold">
                {meta?.patientName ?? row.receipt_number}
              </BodyText>
              <HelpText>{row.receipt_number}</HelpText>
            </div>
          )
        },
      },
      {
        key: 'amount',
        header: t('reports:money.colAmount'),
        align: 'right',
        render: (row) => (
          <Money amount={row.amount} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'reason',
        header: t('reports:money.colCashierReason'),
        render: (row) => (
          <div className="flex flex-col">
            <BodyText>{data?.staffNameById.get(row.created_by) ?? ''}</BodyText>
            {row.reason ? <HelpText>{row.reason}</HelpText> : null}
          </div>
        ),
      },
    ],
    [currency, data, lang, mode, t, timeZone],
  )

  const handleStep = (delta: number) => {
    if (mode === 'day') {
      setSearchParams({
        mode: 'day',
        date: shiftDateKey(anchorDateKey, delta),
      })
    } else {
      setSearchParams({
        mode: 'month',
        date: `${shiftMonthKey(monthKey, delta)}-01`,
      })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Choice<'day' | 'month'>
          ariaLabel={t('reports:money.modeDay')}
          options={[
            { value: 'day', label: t('reports:money.modeDay') },
            { value: 'month', label: t('reports:money.modeMonth') },
          ]}
          value={mode}
          onChange={(next) =>
            setSearchParams({ mode: next, date: anchorDateKey })
          }
        />
        <Button type="button" variant="other" onClick={() => handleStep(-1)}>
          {t('reports:money.prev')}
        </Button>
        {mode === 'day' ? (
          <Field
            label={t('reports:money.dateLabel')}
            type="date"
            value={anchorDateKey}
            onChange={(val) => {
              if (val) setSearchParams({ mode: 'day', date: val })
            }}
          />
        ) : (
          <BodyText weight="bold">
            {formatMonthHeadingLabel(monthKey, lang)}
          </BodyText>
        )}
        <Button
          type="button"
          variant="other"
          disabled={
            mode === 'day'
              ? anchorDateKey >= todayDateKey
              : monthKey >= monthKeyFromDateKey(todayDateKey)
          }
          onClick={() => handleStep(1)}
        >
          {t('reports:money.next')}
        </Button>
      </div>

      {loading || !data || !activeTotals ? (
        <LoadingRows rows={6} />
      ) : (
        <>
          <OfficeFigures
            items={[
              {
                id: 'billed',
                label: t('reports:money.billed'),
                value: formatMoney(activeTotals.billed, currency, lang, true),
              },
              {
                id: 'received',
                label: t('reports:money.received'),
                value: formatMoney(activeTotals.received, currency, lang, true),
                detail: t('reports:office.grossCollections'),
              },
              {
                id: 'refunds',
                label: t('reports:money.refunds'),
                value: formatMoney(activeTotals.refunds, currency, lang, true),
              },
              {
                id: 'net',
                label: t('reports:money.receivedLessRefunds'),
                value: formatMoney(
                  activeTotals.receivedLessRefunds,
                  currency,
                  lang,
                  true,
                ),
                accent: true,
                detail: t('reports:office.afterRefunds'),
              },
            ]}
          />

          <HelpText>{t('reports:money.explanation')}</HelpText>

          {activeTotals.billed === 0 &&
          activeTotals.received === 0 &&
          activeTotals.refunds === 0 ? (
            <EmptyState
              title={
                mode === 'day'
                  ? t('reports:money.emptyDayTitle', {
                      day: formatDayHeadingLabel(anchorDateKey, lang),
                    })
                  : t('reports:money.emptyMonthTitle', {
                      month: formatMonthHeadingLabel(monthKey, lang),
                    })
              }
              body={
                mode === 'day'
                  ? t('reports:money.emptyDayBody')
                  : t('reports:money.emptyMonthBody')
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <SectionCard
                  card
                  className="lg:col-span-3"
                  title={t('reports:money.receivedByCashier')}
                >
                  <DataTable
                    office
                    columns={cashierColumns}
                    rows={cashierRows}
                  />
                </SectionCard>
                <SectionCard
                  card
                  className="lg:col-span-2"
                  title={t('reports:money.billedByType')}
                >
                  <ValueBars
                    rows={activeTotals.billedByType.map((row) => ({
                      id: row.bucket,
                      label: t(`reports:money.types.${row.bucket}`),
                      value: row.amount,
                      formatted: formatMoney(row.amount, currency, lang, true),
                    }))}
                  />
                </SectionCard>
              </div>

              {mode === 'month' && data.monthReport ? (
                <SectionCard title={t('reports:money.dayByDay')}>
                  <DataTable
                    office
                    columns={dayByDayColumns}
                    rows={data.monthReport.days
                      .filter((d) => d.dayKey <= todayDateKey)
                      .map((d) => ({
                        ...d,
                        id: d.dayKey,
                      }))}
                  />
                </SectionCard>
              ) : null}

              <SectionCard title={t('reports:money.refundsHeading')}>
                {activeTotals.refundRows.length === 0 ? (
                  <HelpText>{t('reports:money.noRefunds')}</HelpText>
                ) : (
                  <DataTable
                    office
                    columns={refundColumns}
                    rows={activeTotals.refundRows}
                  />
                )}
              </SectionCard>
            </>
          )}
        </>
      )}
    </div>
  )
}
