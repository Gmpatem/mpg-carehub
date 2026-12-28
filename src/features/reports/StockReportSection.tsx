import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Segment } from '@/components/shared/Segment'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { stockReportCountQuantities } from '@/rules/reports'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SearchBox } from '@/components/shared/SearchBox'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { useI18nNamespaces } from '@/i18n'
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
  const { t, i18n } = useTranslation(['reports', 'inventory'])
  const inventoryWordsReady = useI18nNamespaces(['inventory'])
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
  const [tab, setTab] = useState(searchParams.get('tab') ?? 'overview')
  const [departmentQuery, setDepartmentQuery] = useState('')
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
    if (!data || !inventoryWordsReady) return null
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
            { header: t('accountant.issuedBy'), width: 24 },
          ],
          rows: (giftsRows ?? []).map((r) => [
            t(`inventory:departments.${r.department}`, {
              defaultValue: r.department,
            }),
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
  }, [
    data,
    clinic.name,
    t,
    todayDateKey,
    giftsMonth,
    giftsRows,
    inventoryWordsReady,
  ])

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
        key: 'expected',
        header: t('accountant.expected'),
        render: (row) =>
          stockReportCountQuantities(
            countDiffsData.data?.countLines ?? [],
            row.document_id,
            row.product_id,
          )?.expected ?? '\u2014',
      },
      {
        key: 'counted',
        header: t('accountant.counted'),
        render: (row) =>
          stockReportCountQuantities(
            countDiffsData.data?.countLines ?? [],
            row.document_id,
            row.product_id,
          )?.counted ?? '\u2014',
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
    [data, lang, t, timeZone, countDiffsData.data?.countLines],
  )

  if (loading || !data || !inventoryWordsReady) {
    return <LoadingRows rows={6} />
  }

  const s = data.summary
  const monthly = countDiffsData.data ?? data
  const verification = (documentId: string | null, eligible = true) => {
    if (!eligible)
      return <Status tone="info" label={t('accountant.notRequired')} />
    const check = monthly.checks
      .filter((item) => item.target_id === documentId)
      .sort((a, b) => b.checked_at.localeCompare(a.checked_at))[0]
    return (
      <Status
        tone={!check ? 'warn' : check.verdict === 'ok' ? 'ok' : 'bad'}
        label={t(
          !check
            ? 'accountant.pending'
            : check.verdict === 'ok'
              ? 'accountant.checked'
              : 'stockChecks.somethingWrong',
        )}
      />
    )
  }
  const openProduct = (id: string) =>
    void navigate(hospitalPath(hospitalCode, `stock/product/${id}`))
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segment
          className="w-auto"
          appearance="underline"
          ariaLabel={t('stock.title')}
          value={tab}
          onChange={(value) => {
            setTab(value)
            const next = new URLSearchParams(searchParams)
            next.set('tab', value)
            setSearchParams(next)
          }}
          options={['overview', 'monthly', 'departments'].map((value) => ({
            value,
            label: t(`accountant.stockTabs.${value}`),
          }))}
        />
        {canCountStock ? (
          <Button
            variant="main"
            onClick={() =>
              void navigate(hospitalPath(hospitalCode, 'stock/count'))
            }
          >
            {t('stock.countStockButton')}
          </Button>
        ) : null}
      </div>
      {tab === 'overview' ? (
        <>
          <OfficeFigures
            items={[
              {
                id: 'value',
                label: t('stock.stockValue'),
                value: (
                  <Money
                    amount={s.stockValue}
                    currency={currency}
                    locale={lang}
                  />
                ),
              },
              {
                id: 'products',
                label: t('stock.products'),
                value: formatInteger(s.productCount, lang),
              },
              {
                id: 'cost',
                label: t('stock.unknownCost'),
                value: formatInteger(s.unknownCostCount, lang),
              },
              {
                id: 'expired',
                label: t('stock.expired'),
                value: formatInteger(s.expiredProductCount, lang),
              },
            ]}
          />
          <OfficeSection card title={t('stock.lookAtHeading')}>
            <div className="w-full max-w-md">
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
                onSelect={(res) => openProduct(res.id)}
                emptyText={t('stock.nothingToLookAt')}
              />
            </div>
            <Segment
              className="w-auto"
              ariaLabel={t('stock.lookAtHeading')}
              value={filter}
              onChange={(next) => {
                setFilter(next as StockFilter)
                const params = new URLSearchParams(searchParams)
                params.set('filter', next)
                setSearchParams(params)
              }}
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
            />
            <DataTable
              office
              columns={productColumns}
              rows={filteredProducts}
              onRowOpen={(row) => openProduct(row.id)}
              empty={<HelpText>{t('stock.nothingToLookAt')}</HelpText>}
            />
          </OfficeSection>
        </>
      ) : tab === 'monthly' ? (
        <>
          <div className="max-w-xs">
            <Field
              label={t('stock.countDiffsMonth')}
              type="month"
              value={countDiffsMonth}
              onChange={setCountDiffsMonth}
            />
          </div>
          <OfficeSection card title={t('stock.countDiffsHeading')}>
            <DataTable
              office
              columns={[
                ...countDiffColumns,
                {
                  key: 'review',
                  header: t('accountant.verdict'),
                  render: (row) => verification(row.document_id),
                },
              ]}
              rows={monthly.summary.countDifferences}
              onRowOpen={(row) => openProduct(row.product_id)}
              empty={<HelpText>{t('stock.noCountDiffs')}</HelpText>}
            />
          </OfficeSection>
          <OfficeSection
            card
            title={t('stock.removedHeading')}
            action={
              <BodyText weight="bold">
                <Money
                  amount={monthly.summary.removedTotalValue}
                  currency={currency}
                  locale={lang}
                />
              </BodyText>
            }
          >
            <DataTable
              office
              rows={monthly.removedOperations}
              empty={<HelpText>{t('stock.noCountDiffs')}</HelpText>}
              onRowOpen={(row) => openProduct(row.productId)}
              columns={[
                {
                  key: 'date',
                  header: t('stock.colDate'),
                  render: (row) => formatDate(row.createdAt, lang, timeZone),
                },
                {
                  key: 'product',
                  header: t('stock.colProduct'),
                  render: (row) =>
                    monthly.productNameById.get(row.productId) ?? '\u2014',
                },
                {
                  key: 'quantity',
                  header: t('stockChecks.colQty'),
                  render: (row) => row.quantity,
                },
                {
                  key: 'reason',
                  header: t('stock.colReason'),
                  render: (row) => t(`stock.reasons.${row.reason}`),
                },
                {
                  key: 'value',
                  header: t('stock.colValue'),
                  render: (row) =>
                    row.value === null ? (
                      t('accountant.notCosted')
                    ) : (
                      <div>
                        <Money
                          amount={row.value}
                          currency={currency}
                          locale={lang}
                        />
                        {row.atSellingPrice ? (
                          <HelpText>{t('stock.atSellingPrice')}</HelpText>
                        ) : null}
                      </div>
                    ),
                },
                {
                  key: 'staff',
                  header: t('stock.colWho'),
                  render: (row) =>
                    monthly.staffNameById.get(row.createdBy) ?? '\u2014',
                },
                {
                  key: 'review',
                  header: t('accountant.verdict'),
                  render: (row) =>
                    verification(
                      row.documentId,
                      row.reason !== 'expired' &&
                        row.reason !== 'sent_back_to_supplier',
                    ),
                },
              ]}
            />
            <HelpText>{t('stock.removedValueHelp')}</HelpText>
          </OfficeSection>
        </>
      ) : (
        <OfficeSection
          card
          title={t('stock.giftsHeading')}
          action={
            <Field
              label={t('stock.giftsMonth')}
              type="month"
              value={giftsMonth}
              onChange={setGiftsMonth}
            />
          }
        >
          <div className="max-w-sm">
            <Field
              label={t('accountant.findDepartmentProduct')}
              value={departmentQuery}
              onChange={setDepartmentQuery}
            />
          </div>
          <DataTable
            office
            rows={(giftsRows ?? []).filter((row) =>
              `${t(`inventory:departments.${row.department}`, { defaultValue: row.department })} ${row.productName}`
                .toLocaleLowerCase()
                .includes(departmentQuery.trim().toLocaleLowerCase()),
            )}
            empty={<HelpText>{t('stock.giftsEmpty')}</HelpText>}
            columns={[
              {
                key: 'department',
                header: t('stock.giftsColDept'),
                render: (row) =>
                  t(`inventory:departments.${row.department}`, {
                    defaultValue: row.department,
                  }),
              },
              {
                key: 'product',
                header: t('stock.giftsColProduct'),
                render: (row) => row.productName,
              },
              {
                key: 'quantity',
                header: t('stock.giftsColQty'),
                render: (row) => (
                  <div>
                    {formatInteger(row.quantity, lang)}
                    {row.muchMore ? (
                      <Status tone="warn" label={t('stock.giftsMuchMore')} />
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'previous',
                header: t('stock.giftsColPrev'),
                render: (row) => formatInteger(row.prevQuantity, lang),
              },
              {
                key: 'staff',
                header: t('accountant.issuedBy'),
                render: (row) => row.people.join(', '),
              },
              {
                key: 'history',
                header: '',
                render: (row) => (
                  <Button
                    variant="link"
                    onClick={() => openProduct(row.productId)}
                  >
                    {t('accountant.history')}
                  </Button>
                ),
              },
            ]}
          />
        </OfficeSection>
      )}
    </div>
  )
}
