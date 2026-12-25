import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Field } from '@/components/shared/Field'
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
import { useDebtsReportData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import type { ExcelSheetSpec } from '@/lib/exportExcel'
import { formatDate, formatInteger } from '@/lib/format'
import type { DebtVisitDetail, DebtorRow } from '@/rules/reports'

type DebtFilter = 'all' | 'older' | 'admitted'

interface DebtorTableRow extends DebtorRow {
  id: string
  patientName: string
  patientNumber: string
  phone: string
}

export function DebtsSection({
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
  const { setExportSpec, setHeading } = useReportsLayoutContext()

  const initialFilter =
    searchParams.get('filter') === 'older'
      ? 'older'
      : searchParams.get('filter') === 'admitted'
        ? 'admitted'
        : 'all'
  const [filter, setFilter] = useState<DebtFilter>(initialFilter)
  const [query, setQuery] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(50)
  const selectedParam = searchParams.get('patient')

  const { data, loading } = useDebtsReportData(
    hospitalCode,
    clinic,
    todayDateKey,
  )
  const currency = clinic.currency
  const timeZone = clinic.time_zone

  useEffect(() => {
    setHeading(t('debts.title'))
  }, [setHeading, t])

  const allRows = useMemo<DebtorTableRow[]>(() => {
    if (!data) return []
    return data.summary.debtors.map((d) => {
      const pt = d.patient_id ? data.patientById.get(d.patient_id) : undefined
      return {
        ...d,
        id: d.key,
        patientName: pt?.full_name || t('debts.walkIn'),
        patientNumber: pt?.patient_number || '',
        phone: pt?.phone || '',
      }
    })
  }, [data, t])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allRows.filter((row) => {
      if (filter === 'older' && row.ageDays <= 30) return false
      if (filter === 'admitted' && !row.isAdmitted) return false
      if (q) {
        return (
          row.patientName.toLowerCase().includes(q) ||
          row.patientNumber.toLowerCase().includes(q) ||
          row.phone.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [allRows, filter, query])

  const selectedDebtor = useMemo(
    () =>
      selectedParam
        ? (allRows.find((r) => r.id === selectedParam) ?? null)
        : null,
    [allRows, selectedParam],
  )

  const exportSpec = useMemo((): {
    fileName: string
    sheets: ExcelSheetSpec[]
  } | null => {
    if (!data) return null
    return {
      fileName: `debts-${todayDateKey}.xlsx`,
      sheets: [
        {
          sheetName: t('debts.title'),
          title: t('debts.title'),
          periodLabel: todayDateKey,
          hospitalName: clinic.name,
          columns: [
            { header: t('debts.colPatient'), width: 28 },
            { header: t('debts.colNumber'), width: 14 },
            { header: t('debts.colPhone'), width: 18 },
            {
              header: t('debts.colOldest'),
              width: 16,
              format: 'dd/mm/yyyy',
            },
            { header: t('debts.colOwed'), width: 16, format: '#,##0' },
          ],
          rows: filteredRows.map((row) => [
            row.patientName,
            row.patientNumber,
            row.phone,
            new Date(`${row.oldestDayKey}T12:00:00Z`),
            row.totalOwed,
          ]),
        },
      ],
    }
  }, [data, clinic.name, filteredRows, t, todayDateKey])

  useEffect(() => {
    setExportSpec(exportSpec)
    return () => setExportSpec(null)
  }, [exportSpec, setExportSpec])

  const columns = useMemo<readonly DataTableColumn<DebtorTableRow>[]>(
    () => [
      {
        key: 'patient',
        header: t('debts.colPatient'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="link"
              onClick={() => setSearchParams({ patient: row.id })}
            >
              {row.patientName}
            </Button>
            {row.isAdmitted ? (
              <Status tone="info" label={t('debts.admittedTag')} />
            ) : null}
          </div>
        ),
      },
      {
        key: 'number',
        header: t('debts.colNumber'),
        render: (row) => row.patientNumber || '—',
      },
      {
        key: 'phone',
        header: t('debts.colPhone'),
        render: (row) => row.phone || t('debts.notGiven'),
      },
      {
        key: 'oldest',
        header: t('debts.colOldest'),
        render: (row) => (
          <div className="flex flex-col">
            <BodyText>
              {formatDate(`${row.oldestDayKey}T12:00:00Z`, lang, timeZone)}
            </BodyText>
            <HelpText>
              {row.ageDays === 0
                ? t('debts.today')
                : t('debts.daysAgo', { count: row.ageDays })}
            </HelpText>
          </div>
        ),
      },
      {
        key: 'owed',
        header: t('debts.colOwed'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money amount={row.totalOwed} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
    ],
    [currency, lang, setSearchParams, t, timeZone],
  )

  const detailColumns = useMemo<
    readonly DataTableColumn<DebtVisitDetail & { id: string }>[]
  >(
    () => [
      {
        key: 'visit',
        header: t('debts.detailVisit'),
        render: (row) => (
          <BodyText weight="semibold">{row.visit_number}</BodyText>
        ),
      },
      {
        key: 'date',
        header: t('debts.detailDate'),
        render: (row) => formatDate(row.opened_at, lang, timeZone),
      },
      {
        key: 'total',
        header: t('debts.detailTotal'),
        align: 'right',
        render: (row) => (
          <Money amount={row.totalWithRoom} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'paid',
        header: t('debts.detailPaid'),
        align: 'right',
        render: (row) => (
          <Money amount={row.paid} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'owed',
        header: t('debts.detailOwed'),
        align: 'right',
        render: (row) => (
          <BodyText weight="bold" numeric>
            <Money amount={row.owed} currency={currency} locale={lang} />
          </BodyText>
        ),
      },
    ],
    [currency, lang, t, timeZone],
  )

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const visibleRows = filteredRows.slice(0, visibleLimit)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SectionCard>
          <HelpText>{t('debts.owedByPatients')}</HelpText>
          <Money
            amount={data.summary.totalOwed}
            currency={currency}
            locale={lang}
            size="balance"
          />
        </SectionCard>
        <SectionCard>
          <HelpText>{t('debts.patientsWhoOwe')}</HelpText>
          <BodyText weight="bold" numeric>
            {formatInteger(data.summary.patientCount, lang)}
          </BodyText>
        </SectionCard>
        <SectionCard>
          <HelpText>{t('debts.olderThan30')}</HelpText>
          <Money
            amount={data.summary.olderThan30DaysAmount}
            currency={currency}
            locale={lang}
            size="balance"
          />
        </SectionCard>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field
            label={t('debts.findPatient')}
            placeholder={t('debts.findPlaceholder')}
            value={query}
            onChange={setQuery}
          />
        </div>
        <Choice<DebtFilter>
          ariaLabel={t('debts.title')}
          options={[
            {
              value: 'all',
              label: t('debts.filterAll', { count: data.summary.patientCount }),
            },
            {
              value: 'older',
              label: t('debts.filterOlder', {
                count: data.summary.olderThan30DaysCount,
              }),
            },
            {
              value: 'admitted',
              label: t('debts.filterAdmitted', {
                count: data.summary.admittedCount,
              }),
            },
          ]}
          value={filter}
          onChange={(v) => {
            setFilter(v)
            setVisibleLimit(50)
          }}
        />
      </div>

      {filteredRows.length === 0 ? (
        <EmptyState title={t('debts.emptyTitle')} body={t('debts.emptyBody')} />
      ) : (
        <SectionCard>
          <DataTable columns={columns} rows={visibleRows} />
          {filteredRows.length > visibleLimit ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="other"
                onClick={() => setVisibleLimit((v) => v + 50)}
              >
                {t('debts.showMore')}
              </Button>
            </div>
          ) : null}
        </SectionCard>
      )}

      <Dialog
        open={selectedDebtor !== null}
        onOpenChange={(open) => {
          if (!open) setSearchParams({})
        }}
      >
        <DialogContent>
          {selectedDebtor ? (
            <>
              <DialogHeader>
                <DialogTitle>{selectedDebtor.patientName}</DialogTitle>
                <DialogDescription>
                  {[
                    selectedDebtor.patientNumber,
                    selectedDebtor.phone || t('debts.notGiven'),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <DataTable
                  columns={detailColumns}
                  rows={selectedDebtor.visits.map((v) => ({
                    ...v,
                    id: v.visit_id,
                  }))}
                />
                <div className="flex items-center justify-between">
                  <BodyText weight="semibold">{t('debts.owedInAll')}</BodyText>
                  <Money
                    amount={selectedDebtor.totalOwed}
                    currency={currency}
                    locale={lang}
                    showCurrency
                    size="total"
                  />
                </div>
                <HelpText>{t('debts.detailHelp')}</HelpText>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setSearchParams({})}
                >
                  {t('debts.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
