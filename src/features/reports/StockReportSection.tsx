import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { hospitalPath } from '@/config/hospital'
import { useDepartmentGiftsReport, useStockReportData } from '@/db/reports'
import { useProductCatalogSearch } from '@/db/stock'
import type { ClinicRecord } from '@/db/types'
import { roleAllowsAction } from '@/rules/permissions'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import type { ExcelSheetSpec } from '@/lib/exportExcel'
import { formatDate, formatInteger } from '@/lib/format'
import { Field } from '@/components/shared/Field'
import type {
  StockReportCountDiffRow,
  StockReportProductRow,
  StockReportRemovedReasonRow,
} from '@/rules/reports'
import { formatExpiryMonthYear } from '@/rules/stock'

type StockFilter = 'all' | 'out_of_stock' | 'low' | 'expiring' | 'expired'

export function StockReportSection({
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
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const outletCtx = useOutletContext<
    { activeStaffRoles?: string[] } | undefined
  >()
  const canCountStock = roleAllowsAction(
    outletCtx?.activeStaffRoles ?? [],
    'stock.count',
  )
  const { setExportSpec, setHeading } = useReportsLayoutContext()

  const rawFilter = searchParams.get('filter')
  const initialFilter: StockFilter =
    rawFilter === 'out_of_stock' ||
    rawFilter === 'low' ||
    rawFilter === 'expiring' ||
    rawFilter === 'expired'
      ? rawFilter
      : 'all'
  const [filter, setFilter] = useState<StockFilter>(initialFilter)
  const [giftsMonth, setGiftsMonth] = useState(todayDateKey.slice(0, 7))
  const [countDiffsMonth, setCountDiffsMonth] = useState(
    todayDateKey.slice(0, 7),
  )
  const [productQuery, setProductQuery] = useState('')
  const { items: productResults, resolvedQuery: productResolvedQuery } =
    useProductCatalogSearch(hospitalCode, productQuery, { limit: 10 })

  const { data, loading } = useStockReportData(
    hospitalCode,
    clinic,
    todayDateKey,
  )
  const countDiffsData = useStockReportData(
    hospitalCode,
    clinic,
    /^\d{4}-\d{2}$/.test(countDiffsMonth)
      ? `${countDiffsMonth}-28`
      : todayDateKey,
  )
  const giftsRows = useDepartmentGiftsReport(
    hospitalCode,
    clinic.id,
    giftsMonth,
  )
  const currency = clinic.currency
  const timeZone = clinic.time_zone

  useEffect(() => {
    setHeading(t('stock.title'))
  }, [setHeading, t])

  const filteredProducts = useMemo(() => {
    if (!data) return []
    if (filter === 'all') return data.summary.lookAtProducts
    return data.summary.lookAtProducts.filter((p) =>
      p.allWarnings.includes(filter),
    )
  }, [data, filter])

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data) return null
    return {
      fileName: `stock-report-${todayDateKey}.xlsx`,
      sheets: [
        {
          sheetName: t('stock.lookAtHeading'),
          title: t('stock.title'),
          periodLabel: todayDateKey,
          hospitalName: clinic.name,
          columns: [
            { header: t('stock.colProduct'), width: 32 },
            { header: t('stock.colInStock'), width: 14, format: '#,##0' },
            { header: t('stock.colReason'), width: 18 },
          ],
          rows: data.summary.lookAtProducts.map((p) => [
            [p.name, p.strength].filter(Boolean).join(' '),
            p.totalQty,
            p.worstWarning === 'out_of_stock'
              ? t('stock.badgeOut')
              : p.worstWarning === 'expired'
                ? t('stock.badgeExpired')
                : p.worstWarning === 'expiring'
                  ? t('stock.badgeExpiring')
                  : t('stock.badgeLow'),
          ]),
        },
        {
          sheetName: t('stock.removedHeading'),
          title: t('stock.removedHeading'),
          periodLabel: todayDateKey.slice(0, 7),
          hospitalName: clinic.name,
          columns: [
            { header: t('stock.colReason'), width: 20 },
            { header: t('stock.colProducts'), width: 14, format: '#,##0' },
            { header: t('stock.colValue'), width: 18, format: '#,##0' },
          ],
          rows: [
            ...data.summary.removedByReason.map((r) => [
              t(`stock.reasons.${r.reason}`),
              r.productCount,
              r.value,
            ]),
            [
              t('stock.total'),
              data.summary.removedTotalProducts,
              data.summary.removedTotalValue,
            ],
            [
              t('stock.reasons.sent_back_to_supplier'),
              data.summary.sentBackToSupplier.productCount,
              data.summary.sentBackToSupplier.value,
            ],
          ],
        },
        {
          sheetName: t('stock.giftsHeading'),
          title: t('stock.giftsHeading'),
          periodLabel: giftsMonth,
          hospitalName: clinic.name,
          columns: [
            { header: t('stock.giftsColDept'), width: 18 },
            { header: t('stock.giftsColProduct'), width: 28 },
            { header: t('stock.giftsColQty'), width: 18 },
            { header: t('stock.giftsColPrev'), width: 14, format: '#,##0' },
            { header: t('stock.giftsColPerson'), width: 24 },
          ],
          rows: (giftsRows ?? []).map((r) => [
            r.department,
            r.productName,
            r.muchMore
              ? `${r.quantity} (${t('stock.giftsMuchMore')})`
              : r.quantity,
            r.prevQuantity,
            r.people.join(', '),
          ]),
        },
      ],
    }
  }, [data, clinic.name, t, todayDateKey, giftsMonth, giftsRows])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const productColumns = useMemo<
    readonly DataTableColumn<StockReportProductRow>[]
  >(
    () => [
      {
        key: 'product',
        header: t('stock.colProduct'),
        render: (row) => (
          <BodyText weight="semibold">
            {[row.name, row.strength].filter(Boolean).join(' ')}
          </BodyText>
        ),
      },
      {
        key: 'qty',
        header: t('stock.colInStock'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.totalQty, lang)}</BodyText>
        ),
      },
      {
        key: 'status',
        header: '',
        render: (row) => {
          if (row.worstWarning === 'out_of_stock') {
            return <Status tone="bad" label={t('stock.badgeOut')} />
          }
          if (row.worstWarning === 'expired') {
            return (
              <div className="flex flex-wrap items-center gap-2">
                <Status tone="bad" label={t('stock.badgeExpired')} />
                {row.nearestExpiry ? (
                  <HelpText>
                    {formatExpiryMonthYear(row.nearestExpiry)}
                  </HelpText>
                ) : null}
              </div>
            )
          }
          if (row.worstWarning === 'expiring') {
            return (
              <div className="flex flex-wrap items-center gap-2">
                <Status tone="warn" label={t('stock.badgeExpiring')} />
                {row.nearestExpiry ? (
                  <HelpText>
                    {formatExpiryMonthYear(row.nearestExpiry)}
                  </HelpText>
                ) : null}
              </div>
            )
          }
          return (
            <div className="flex flex-wrap items-center gap-2">
              <Status tone="warn" label={t('stock.badgeLow')} />
              <HelpText>
                {t('stock.lowBelow', { level: row.low_stock_level })}
              </HelpText>
            </div>
          )
        },
      },
    ],
    [lang, t],
  )

  const countDiffColumns = useMemo<
    readonly DataTableColumn<StockReportCountDiffRow>[]
  >(
    () => [
      {
        key: 'product',
        header: t('stock.colProduct'),
        render: (row) => (
          <BodyText weight="semibold">
            {data?.productNameById.get(row.product_id) ?? ''}
          </BodyText>
        ),
      },
      {
        key: 'date',
        header: t('stock.colDate'),
        render: (row) =>
          formatDate(`${row.doc_date}T12:00:00Z`, lang, timeZone),
      },
      {
        key: 'diff',
        header: t('stock.colDifference'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            {row.difference > 0 ? `+${row.difference}` : String(row.difference)}
          </BodyText>
        ),
      },
      {
        key: 'who',
        header: t('stock.colWho'),
        render: (row) => data?.staffNameById.get(row.created_by) ?? '',
      },
    ],
    [data, lang, t, timeZone],
  )

  const removedColumns = useMemo<
    readonly DataTableColumn<
      StockReportRemovedReasonRow & { id: string; isTotal?: boolean }
    >[]
  >(
    () => [
      {
        key: 'reason',
        header: t('stock.colReason'),
        render: (row) => (
          <BodyText weight={row.isTotal ? 'bold' : 'semibold'}>
            {row.isTotal ? t('stock.total') : t(`stock.reasons.${row.reason}`)}
          </BodyText>
        ),
      },
      {
        key: 'products',
        header: t('stock.colProducts'),
        align: 'right',
        render: (row) => (
          <BodyText weight={row.isTotal ? 'bold' : 'normal'} numeric>
            {formatInteger(row.productCount, lang)}
          </BodyText>
        ),
      },
      {
        key: 'value',
        header: t('stock.colValue'),
        align: 'right',
        render: (row) => (
          <div className="flex flex-col items-end gap-0.5">
            <BodyText weight={row.isTotal ? 'bold' : 'normal'} numeric>
              <Money amount={row.value} currency={currency} locale={lang} />
            </BodyText>
            {row.atSellingPrice ? (
              <HelpText>{t('stock.atSellingPrice')}</HelpText>
            ) : null}
          </div>
        ),
      },
    ],
    [currency, lang, t],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const s = data.summary

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SectionCard>
          <HelpText>{t('stock.stockValue')}</HelpText>
          <Money
            amount={s.stockValue}
            currency={currency}
            locale={lang}
            size="balance"
          />
        </SectionCard>
        <SectionCard>
          <HelpText>{t('stock.products')}</HelpText>
          <BodyText weight="bold" numeric>
            {formatInteger(s.productCount, lang)}
          </BodyText>
        </SectionCard>
        <SectionCard>
          <HelpText>{t('stock.unknownCost')}</HelpText>
          <BodyText weight="bold" numeric>
            {formatInteger(s.unknownCostCount, lang)}
          </BodyText>
        </SectionCard>
        <SectionCard>
          <HelpText>{t('stock.expired')}</HelpText>
          <BodyText weight="bold" numeric>
            {formatInteger(s.expiredProductCount, lang)}
          </BodyText>
        </SectionCard>
      </div>

      <SectionCard>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-60 flex-1">
            <SearchBox
              label={t('stock.searchAllProducts')}
              placeholder={t('stock.searchAllProductsPlaceholder')}
              value={productQuery}
              onChange={setProductQuery}
              resultsQuery={productResolvedQuery}
              results={productResults.map((p) => ({
                id: p.product.id,
                name: [p.product.name, p.product.strength]
                  .filter(Boolean)
                  .join(' '),
              }))}
              onSelect={(res) => {
                void navigate(
                  hospitalPath(hospitalCode, `stock/product/${res.id}`),
                )
              }}
              emptyText={t('stock.nothingToLookAt')}
            />
          </div>
          {canCountStock ? (
            <Button
              type="button"
              variant="other"
              onClick={() =>
                void navigate(hospitalPath(hospitalCode, 'stock/count'))
              }
            >
              {t('stock.countStockButton')}
            </Button>
          ) : null}
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('stock.lookAtHeading')}>
          <div className="flex flex-col gap-3">
            <Choice<StockFilter>
              ariaLabel={t('stock.lookAtHeading')}
              options={[
                {
                  value: 'all',
                  label: t('stock.filterAll', {
                    count: s.lookAtProducts.length,
                  }),
                },
                {
                  value: 'out_of_stock',
                  label: t('stock.filterOut', { count: s.outOfStockCount }),
                },
                {
                  value: 'low',
                  label: t('stock.filterLow', { count: s.lowCount }),
                },
                {
                  value: 'expiring',
                  label: t('stock.filterExpiring', { count: s.expiringCount }),
                },
                {
                  value: 'expired',
                  label: t('stock.filterExpired', {
                    count: s.expiredProductCount,
                  }),
                },
              ]}
              value={filter}
              onChange={(next) => {
                setFilter(next)
                setSearchParams(next === 'all' ? {} : { filter: next })
              }}
            />

            {filteredProducts.length === 0 ? (
              <HelpText>{t('stock.nothingToLookAt')}</HelpText>
            ) : (
              <DataTable columns={productColumns} rows={filteredProducts} />
            )}
          </div>
        </SectionCard>

        <div className="flex flex-col gap-4">
          <SectionCard title={t('stock.countDiffsHeading')}>
            <div className="flex flex-col gap-2">
              <div className="max-w-xs">
                <Field
                  label={t('stock.countDiffsMonth')}
                  type="text"
                  maxLength={7}
                  value={countDiffsMonth}
                  onChange={setCountDiffsMonth}
                />
              </div>
              {(
                countDiffsData.data?.summary.countDifferences ??
                s.countDifferences
              ).length === 0 ? (
                <HelpText>{t('stock.noCountDiffs')}</HelpText>
              ) : (
                <DataTable
                  columns={countDiffColumns}
                  rows={
                    countDiffsData.data?.summary.countDifferences ??
                    s.countDifferences
                  }
                />
              )}
            </div>
          </SectionCard>

          <SectionCard title={t('stock.removedHeading')}>
            <div className="flex flex-col gap-2">
              <DataTable
                columns={removedColumns}
                rows={[
                  ...s.removedByReason.map((r) => ({ ...r, id: r.reason })),
                  {
                    id: '__total__',
                    reason: 'other',
                    productCount: s.removedTotalProducts,
                    value: s.removedTotalValue,
                    isTotal: true,
                  },
                  {
                    id: 'sent_back_to_supplier',
                    ...s.sentBackToSupplier,
                  },
                ]}
              />
              <HelpText>{t('stock.removedValueHelp')}</HelpText>
            </div>
          </SectionCard>
        </div>
      </div>

      <SectionCard title={t('stock.giftsHeading')}>
        <div className="flex flex-col gap-3">
          <div className="max-w-xs">
            <Field
              label={t('stock.giftsMonth')}
              type="text"
              maxLength={7}
              value={giftsMonth}
              onChange={setGiftsMonth}
            />
          </div>
          {!giftsRows || giftsRows.length === 0 ? (
            <HelpText>{t('stock.giftsEmpty')}</HelpText>
          ) : (
            <DataTable
              mobileCards
              rows={giftsRows}
              columns={[
                {
                  key: 'department',
                  header: t('stock.giftsColDept'),
                  render: (r) => r.department,
                },
                {
                  key: 'product',
                  header: t('stock.giftsColProduct'),
                  render: (r) => (
                    <BodyText weight="semibold">{r.productName}</BodyText>
                  ),
                },
                {
                  key: 'qty',
                  header: t('stock.giftsColQty'),
                  align: 'right',
                  render: (r) => (
                    <div className="flex items-center justify-end gap-2">
                      <BodyText numeric>
                        {formatInteger(r.quantity, lang)}
                      </BodyText>
                      {r.muchMore ? (
                        <Status tone="warn" label={t('stock.giftsMuchMore')} />
                      ) : null}
                    </div>
                  ),
                },
                {
                  key: 'prev',
                  header: t('stock.giftsColPrev'),
                  align: 'right',
                  render: (r) => (
                    <BodyText numeric>
                      {formatInteger(r.prevQuantity, lang)}
                    </BodyText>
                  ),
                },
                {
                  key: 'person',
                  header: t('stock.giftsColPerson'),
                  render: (r) => r.people.join(', ') || '—',
                },
              ]}
            />
          )}
        </div>
      </SectionCard>
    </div>
  )
}
