import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { formatMonthHeadingLabel, useReportsOverviewData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatMoney } from '@/lib/money'
import { formatInteger } from '@/lib/format'
import type { ExcelSheetSpec } from '@/lib/exportExcel'

interface LookRow {
  id: string
  label: string
  count: number
  targetPath: string
}

interface DebtPreviewRow {
  id: string
  patientName: string
  owed: number
}

export function OverviewSection({
  hospitalCode,
  clinic,
  todayDateKey,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
}) {
  const { t, i18n } = useTranslation('reports')
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setExportSpec, setHeading } = useReportsLayoutContext()
  const { data, loading } = useReportsOverviewData(
    hospitalCode,
    clinic,
    todayDateKey,
  )

  useEffect(() => {
    setHeading(t('overview.title'))
  }, [setHeading, t])

  const currency = clinic.currency

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data) return null
    const monthLabel = formatMonthHeadingLabel(data.thisMonthKey, lang)
    return {
      fileName: `overview-${todayDateKey}.xlsx`,
      sheets: [
        {
          sheetName: t('overview.title'),
          title: t('overview.title'),
          periodLabel: `${todayDateKey} (${monthLabel})`,
          hospitalName: clinic.name,
          columns: [
            { header: t('overview.colWhat'), width: 36 },
            { header: t('overview.colHowMany'), width: 18, format: '#,##0' },
          ],
          rows: [
            [t('overview.receivedToday'), data.receivedToday],
            [
              t('overview.receivedInMonth', { month: monthLabel }),
              data.receivedThisMonth,
            ],
            [t('overview.owedByPatients'), data.debts.totalOwed],
            [t('overview.admittedNow'), data.debts.admittedCount],
            [t('overview.issuesToCheck'), data.openIssuesCount],
            [t('overview.closingsWithDiffMonth'), data.closingsWithDiffCount],
            [t('overview.productsOutOfStock'), data.stock.outOfStockCount],
            [t('overview.productsLowStock'), data.stock.lowCount],
            [t('overview.productsExpired'), data.stock.expiredProductCount],
            [
              t('overview.productsExpiring', {
                days: clinic.expiry_warning_days,
              }),
              data.stock.expiringCount,
            ],
          ],
        },
      ],
    }
  }, [data, clinic.name, clinic.expiry_warning_days, lang, t, todayDateKey])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const lookRows = useMemo<LookRow[]>(() => {
    if (!data) return []
    const items: LookRow[] = [
      ...(data.cashToReceiveCount > 0
        ? [
            {
              id: 'cash_to_receive',
              label: t('overview.cashToReceive', {
                count: data.cashToReceiveCount,
                amount: formatMoney(data.cashToReceiveAmount, currency, lang),
              }),
              count: data.cashToReceiveCount,
              targetPath: 'reports/closings',
            },
          ]
        : []),
      ...(data.unpricedGivenItemsCount > 0
        ? [
            {
              id: 'unpriced_items',
              label: t('overview.unpricedGivenItems', {
                count: data.unpricedGivenItemsCount,
              }),
              count: data.unpricedGivenItemsCount,
              targetPath: 'reports/missing-prices',
            },
          ]
        : []),
      ...(data.unpricedProductsCount > 0
        ? [
            {
              id: 'unpriced_products',
              label: t('overview.unpricedProducts', {
                count: data.unpricedProductsCount,
              }),
              count: data.unpricedProductsCount,
              targetPath: 'settings/prices?filter=price_needed',
            },
          ]
        : []),
      {
        id: 'issues',
        label: t('overview.issuesToCheck'),
        count: data.openIssuesCount,
        targetPath: 'reports/issues',
      },
      {
        id: 'closings',
        label: t('overview.closingsWithDiffMonth'),
        count: data.closingsWithDiffCount,
        targetPath: 'reports/closings?diff=1',
      },
      {
        id: 'out',
        label: t('overview.productsOutOfStock'),
        count: data.stock.outOfStockCount,
        targetPath: 'reports/stock?filter=out_of_stock',
      },
      {
        id: 'low',
        label: t('overview.productsLowStock'),
        count: data.stock.lowCount,
        targetPath: 'reports/stock?filter=low',
      },
      {
        id: 'expired',
        label: t('overview.productsExpired'),
        count: data.stock.expiredProductCount,
        targetPath: 'reports/stock?filter=expired',
      },
      {
        id: 'expiring',
        label: t('overview.productsExpiring', {
          days: clinic.expiry_warning_days,
        }),
        count: data.stock.expiringCount,
        targetPath: 'reports/stock?filter=expiring',
      },
    ]
    return items.filter((it) => it.count > 0)
  }, [data, clinic.expiry_warning_days, t])

  const debtRows = useMemo<DebtPreviewRow[]>(() => {
    if (!data) return []
    return data.debts.debtors.slice(0, 5).map((d) => {
      const pt = d.patient_id ? data.patientById.get(d.patient_id) : undefined
      return {
        id: d.key,
        patientName: pt?.full_name || t('debts.walkIn'),
        owed: d.totalOwed,
      }
    })
  }, [data, t])

  const lookColumns = useMemo<readonly DataTableColumn<LookRow>[]>(
    () => [
      {
        key: 'what',
        header: t('overview.colWhat'),
        render: (row) => (
          <Button
            type="button"
            variant="link"
            onClick={() =>
              void navigate(hospitalPath(hospitalCode, row.targetPath))
            }
          >
            {row.label}
          </Button>
        ),
      },
      {
        key: 'count',
        header: t('overview.colHowMany'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            {formatInteger(row.count, lang)}
          </BodyText>
        ),
      },
    ],
    [hospitalCode, lang, navigate, t],
  )

  const debtColumns = useMemo<readonly DataTableColumn<DebtPreviewRow>[]>(
    () => [
      {
        key: 'patient',
        header: t('overview.colPatient'),
        render: (row) => (
          <Button
            type="button"
            variant="link"
            onClick={() =>
              void navigate(
                hospitalPath(
                  hospitalCode,
                  `reports/debts?patient=${encodeURIComponent(row.id)}`,
                ),
              )
            }
          >
            {row.patientName}
          </Button>
        ),
      },
      {
        key: 'owed',
        header: t('overview.colOwed'),
        align: 'right',
        render: (row) => (
          <Money amount={row.owed} currency={currency} locale={lang} />
        ),
      },
    ],
    [currency, hospitalCode, lang, navigate, t],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const thisMonthName = formatMonthHeadingLabel(data.thisMonthKey, lang).split(
    ' ',
  )[0]
  const prevMonthName = formatMonthHeadingLabel(data.prevMonthKey, lang).split(
    ' ',
  )[0]

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SectionCard>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              void navigate(
                hospitalPath(
                  hospitalCode,
                  `reports/money?mode=day&date=${todayDateKey}`,
                ),
              )
            }
          >
            <div className="flex flex-col items-start gap-1">
              <HelpText>{t('overview.receivedToday')}</HelpText>
              <Money
                amount={data.receivedToday}
                currency={currency}
                locale={lang}
                size="balance"
              />
              <HelpText>
                {t('overview.yesterday', {
                  amount: formatMoney(data.receivedYesterday, currency, lang),
                })}
              </HelpText>
            </div>
          </Button>
        </SectionCard>
        <SectionCard>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              void navigate(
                hospitalPath(
                  hospitalCode,
                  `reports/money?mode=month&date=${todayDateKey}`,
                ),
              )
            }
          >
            <div className="flex flex-col items-start gap-1">
              <HelpText>
                {t('overview.receivedInMonth', { month: thisMonthName })}
              </HelpText>
              <Money
                amount={data.receivedThisMonth}
                currency={currency}
                locale={lang}
                size="balance"
              />
              <HelpText>
                {t('overview.prevMonth', {
                  month: prevMonthName,
                  amount: formatMoney(data.receivedPrevMonth, currency, lang),
                })}
              </HelpText>
            </div>
          </Button>
        </SectionCard>
        <SectionCard>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              void navigate(hospitalPath(hospitalCode, 'reports/debts'))
            }
          >
            <div className="flex flex-col items-start gap-1">
              <HelpText>{t('overview.owedByPatients')}</HelpText>
              <Money
                amount={data.debts.totalOwed}
                currency={currency}
                locale={lang}
                size="balance"
              />
              <HelpText>
                {t('overview.patientsCount', {
                  count: data.debts.patientCount,
                })}
              </HelpText>
            </div>
          </Button>
        </SectionCard>
        <SectionCard>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              void navigate(
                hospitalPath(hospitalCode, 'reports/debts?filter=admitted'),
              )
            }
          >
            <div className="flex flex-col items-start gap-1">
              <HelpText>{t('overview.admittedNow')}</HelpText>
              <BodyText weight="bold" numeric>
                {formatInteger(data.debts.admittedCount, lang)}
              </BodyText>
              <HelpText>
                {t('overview.admittedOwe', {
                  amount: formatMoney(data.debts.admittedOwed, currency, lang),
                })}
              </HelpText>
            </div>
          </Button>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('overview.needsLook')}>
          {lookRows.length === 0 ? (
            <EmptyState
              title={t('overview.nothingNeedsLookTitle')}
              body={t('overview.nothingNeedsLookBody')}
            />
          ) : (
            <DataTable columns={lookColumns} rows={lookRows} />
          )}
        </SectionCard>

        <SectionCard title={t('overview.largestDebts')}>
          {debtRows.length === 0 ? (
            <HelpText>{t('overview.noDebts')}</HelpText>
          ) : (
            <div className="flex flex-col gap-3">
              <DataTable columns={debtColumns} rows={debtRows} />
              <div>
                <Button
                  type="button"
                  variant="other"
                  onClick={() =>
                    void navigate(hospitalPath(hospitalCode, 'reports/debts'))
                  }
                >
                  {t('overview.seeAllDebts')}
                </Button>
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  )
}
