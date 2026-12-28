import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useSearchParams } from 'react-router'
import { DataTable } from '@/components/shared/DataTable'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { useCashRecordData, useClosingsReportData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { CashReceiptDialogs } from '@/features/reports/CashReceiptDialogs'
import { CashierShiftPopup } from '@/features/reports/CashierShiftPopup'
import { PharmacyShiftPopup } from '@/features/reports/PharmacyShiftPopup'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { canReceiveCashWithFallback } from '@/rules/permissions'
import { groupSubmittedShifts } from '@/rules/officeReports'
import {
  dateKeyFromIso,
  isClosingWaitingHandover,
  monthKeyFromDateKey,
} from '@/rules/reports'
export function ClosingsSection({
  hospitalCode,
  clinic,
  todayDateKey,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
}) {
  const { t, i18n } = useTranslation(['reports', 'cashier', 'common'])
  const lang = i18n.language
  const actor = useOutletContext<{
    activeStaffId?: string
    activeStaffRoles?: string[]
    activeDeviceId?: string
  }>()
  const [params, setParams] = useSearchParams()
  const [from, setFrom] = useState(`${monthKeyFromDateKey(todayDateKey)}-01`)
  const [to, setTo] = useState(todayDateKey)
  const [receiving, setReceiving] = useState<{
    id: string
    correction: boolean
  } | null>(null)
  const diffOnly = params.get('diff') === '1'
  const day = params.get('day')
  const closingId = params.get('closing')
  const pharmacyId = params.get('pharmacyShift')
  const { setHeading, setExportSpec } = useReportsLayoutContext()
  const { data } = useClosingsReportData(hospitalCode, clinic, from, to, false)
  const selected = useCashRecordData(hospitalCode, closingId)
  const money = (amount: number) =>
    formatMoney(amount, clinic.currency, lang, true)
  const date = useCallback(
    (key: string) =>
      formatDayMonthYear(
        key.length === 10 ? `${key}T12:00:00Z` : key,
        lang,
        key.length === 10 ? 'UTC' : clinic.time_zone,
      ),
    [lang, clinic.time_zone],
  )
  const select = (key: string, value: string | null) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    })
  const groups = useMemo(
    () =>
      data
        ? groupSubmittedShifts(
            data.closings,
            data.pharmacyShifts,
            data.handoversByClosing,
            clinic,
            clinic.time_zone,
          )
        : [],
    [data, clinic],
  )
  const visibleGroups = useMemo(
    () => (diffOnly ? groups.filter((row) => row.hasDifference) : groups),
    [groups, diffOnly],
  )
  const activeDay = groups.find((row) => row.dayKey === day)
  const canReceive = Boolean(
    selected &&
    selected.closing.cashier_id !== actor?.activeStaffId &&
    canReceiveCashWithFallback(
      actor?.activeStaffRoles ?? [],
      clinic.cash_handover_receiver,
      data ? [...data.staffById.values()] : [],
      selected.closing.cashier_id,
    ),
  )
  useEffect(() => {
    setHeading(t('common:menu.shiftReports'))
  }, [setHeading, t])
  useEffect(() => {
    setExportSpec(
      data
        ? {
            fileName: `shift-reports-${from}-${to}.xlsx`,
            sheets: [
              {
                sheetName: t('reports:closings.title'),
                title: t('reports:closings.title'),
                periodLabel: `${from} – ${to}`,
                hospitalName: clinic.name,
                columns: [
                  { header: t('reports:toReceive.colDay'), width: 18 },
                  { header: t('reports:office.cashierShifts'), width: 18 },
                  {
                    header: t('reports:toReceive.pharmacyShiftsHeading'),
                    width: 18,
                  },
                  { header: t('reports:closings.cashCounted'), width: 18 },
                  { header: t('reports:closings.colReceived'), width: 18 },
                ],
                rows: visibleGroups.map((row) => [
                  date(row.dayKey),
                  row.cashierCount,
                  row.pharmacyCount,
                  row.counted,
                  row.received,
                ]),
              },
            ],
          }
        : null,
    )
    return () => setExportSpec(null)
  }, [data, visibleGroups, date, from, to, clinic.name, t, setExportSpec])
  if (!data) return <LoadingRows rows={6} />
  const cashForDay = data.closings.filter(
    (c) => dateKeyFromIso(c.closed_at, clinic.time_zone) === day,
  )
  const pharmacyForDay = data.pharmacyShifts.filter(
    (s) => dateKeyFromIso(s.closed_at, clinic.time_zone) === day,
  )
  const status = (row: (typeof groups)[number]) => (
    <Status
      tone={row.waiting || row.hasDifference ? 'warn' : 'ok'}
      label={
        row.waiting
          ? t('reports:office.waitingCount', { count: row.waiting })
          : row.hasDifference
            ? t('reports:closings.difference')
            : row.cashierCount === 0 || row.counted === 0
              ? t('reports:office.closed')
              : t('reports:closings.receivedState')
      }
    />
  )
  return (
    <>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field
            label={t('reports:closings.from')}
            type="date"
            value={from}
            onChange={(value) => {
              if (value) {
                setFrom(value)
                if (value > to) setTo(value)
              }
            }}
          />
          <Field
            label={t('reports:closings.to')}
            type="date"
            value={to}
            onChange={(value) => {
              if (value) {
                setTo(value)
                if (value < from) setFrom(value)
              }
            }}
          />
          <Segment
            className="w-auto"
            ariaLabel={t('reports:closings.filterAll')}
            value={diffOnly ? 'diff' : 'all'}
            options={[
              { value: 'all', label: t('reports:closings.filterAll') },
              {
                value: 'diff',
                label: t('reports:closings.filterDiff', {
                  count: groups.filter((g) => g.hasDifference).length,
                }),
              },
            ]}
            onChange={(value) => select('diff', value === 'diff' ? '1' : null)}
          />
        </div>
        <OfficeSection title={t('reports:closings.notClosedYet')}>
          <DataTable
            office
            rows={data.notClosedYet}
            empty={<HelpText>{t('reports:closings.noneOpen')}</HelpText>}
            columns={[
              {
                key: 'cashier',
                header: t('reports:closings.colCashier'),
                render: (row) =>
                  data.staffById.get(row.staffId)?.full_name ?? '—',
              },
              {
                key: 'computer',
                header: t('reports:closings.colComputer'),
                render: (row) =>
                  data.deviceById.get(row.deviceId)?.label ?? '—',
              },
              {
                key: 'since',
                header: t('reports:closings.colSince'),
                render: (row) =>
                  `${date(row.earliestTakenAt)} · ${formatTime(row.earliestTakenAt, lang, clinic.time_zone)}`,
              },
              {
                key: 'cash',
                header: t('reports:closings.colCashExpected'),
                render: (row) => money(row.expectedCash),
              },
              {
                key: 'sync',
                header: t('reports:closings.colLastSync'),
                render: (row) =>
                  formatTime(
                    data.deviceById.get(row.deviceId)?.last_seen,
                    lang,
                    clinic.time_zone,
                  ),
              },
            ]}
            footer={t('reports:closings.notClosedHelp')}
          />
        </OfficeSection>
        <OfficeSection
          title={t('reports:office.submittedShifts')}
          description={t('reports:office.groupedClosingDate')}
        >
          <DataTable
            office
            rows={visibleGroups}
            onRowOpen={(row) => select('day', row.dayKey)}
            showMoreLabel={t('reports:live.showMore')}
            empty={<HelpText>{t('reports:closings.emptyTitle')}</HelpText>}
            columns={[
              {
                key: 'day',
                header: t('reports:toReceive.colDay'),
                render: (row) => date(row.dayKey),
              },
              {
                key: 'cashier',
                header: t('reports:office.cashierShifts'),
                render: (row) => row.cashierCount,
              },
              {
                key: 'pharmacy',
                header: t('reports:toReceive.pharmacyShiftsHeading'),
                render: (row) => row.pharmacyCount,
              },
              {
                key: 'counted',
                header: t('reports:closings.cashCounted'),
                render: (row) => money(row.counted),
              },
              {
                key: 'received',
                header: t('reports:closings.colReceived'),
                render: (row) => money(row.received),
              },
              {
                key: 'status',
                header: t('reports:office.handoverStatus'),
                render: status,
              },
            ]}
            footer={t('reports:office.automaticReports')}
          />
        </OfficeSection>
      </div>
      {activeDay && !closingId && !pharmacyId && !receiving ? (
        <Popup
          open
          size="lg"
          title={`${t('reports:closings.title')} · ${date(activeDay.dayKey)}`}
          subtitle={t('reports:office.dayShiftCounts', {
            cashier: activeDay.cashierCount,
            pharmacy: activeDay.pharmacyCount,
          })}
          closeLabel={t('common:actions.close')}
          onClose={() => select('day', null)}
          footerStart={
            <HelpText>
              {t('reports:office.amountsInCurrency', {
                currency: clinic.currency,
              })}
            </HelpText>
          }
          footer={
            <Button variant="main" onClick={() => select('day', null)}>
              {t('common:actions.close')}
            </Button>
          }
        >
          <div className="flex flex-col gap-5">
            <OfficeSection title={t('reports:office.cashierShifts')}>
              <DataTable
                office
                rows={cashForDay}
                columns={[
                  {
                    key: 'cashier',
                    header: t('reports:office.cashierComputer'),
                    render: (c) => (
                      <div>
                        <BodyText weight="semibold">
                          {data.staffById.get(c.cashier_id)?.full_name}
                        </BodyText>
                        <HelpText>
                          {data.deviceById.get(c.device_id)?.label}
                        </HelpText>
                      </div>
                    ),
                  },
                  {
                    key: 'period',
                    header: t('reports:office.period'),
                    render: (c) =>
                      `${formatTime(data.periodFromByClosing.get(c.id), lang, clinic.time_zone)} – ${formatTime(c.closed_at, lang, clinic.time_zone)}`,
                  },
                  {
                    key: 'expected',
                    header: t('reports:closings.colExpected'),
                    render: (c) => money(c.expected_by_method.cash ?? 0),
                  },
                  {
                    key: 'counted',
                    header: t('reports:closings.colCounted'),
                    render: (c) => money(c.counted_cash),
                  },
                  {
                    key: 'difference',
                    header: t('reports:closings.colDifference'),
                    render: (c) => (
                      <ToneText tone={c.difference ? 'bad' : 'normal'}>
                        {money(c.difference)}
                      </ToneText>
                    ),
                  },
                  {
                    key: 'status',
                    header: t('reports:office.handoverStatus'),
                    render: (c) => (
                      <Status
                        tone={
                          isClosingWaitingHandover(
                            c,
                            clinic,
                            data.handoversByClosing.get(c.id) ?? [],
                          )
                            ? 'warn'
                            : 'ok'
                        }
                        label={t(
                          isClosingWaitingHandover(
                            c,
                            clinic,
                            data.handoversByClosing.get(c.id) ?? [],
                          )
                            ? 'reports:closings.waitingHandover'
                            : 'reports:closings.receivedState',
                        )}
                      />
                    ),
                  },
                  {
                    key: 'open',
                    header: '',
                    render: (c) => (
                      <Button
                        variant="other"
                        size="sm"
                        onClick={() => select('closing', c.id)}
                      >
                        {t('reports:live.open')}
                      </Button>
                    ),
                  },
                ]}
                empty={<HelpText>{t('reports:closings.emptyTitle')}</HelpText>}
              />
            </OfficeSection>
            {clinic.modules.includes('pharmacy') ? (
              <OfficeSection
                title={t('reports:toReceive.pharmacyShiftsHeading')}
              >
                <DataTable
                  office
                  rows={pharmacyForDay}
                  columns={[
                    {
                      key: 'name',
                      header: t('reports:office.pharmacistComputer'),
                      render: (s) => (
                        <div>
                          <BodyText weight="semibold">
                            {data.staffById.get(s.pharmacist_id)?.full_name}
                          </BodyText>
                          <HelpText>
                            {data.deviceById.get(s.device_id)?.label}
                          </HelpText>
                        </div>
                      ),
                    },
                    {
                      key: 'period',
                      header: t('reports:office.period'),
                      render: (s) =>
                        `${formatTime(s.period_from, lang, clinic.time_zone)} – ${formatTime(s.closed_at, lang, clinic.time_zone)}`,
                    },
                    {
                      key: 'status',
                      header: t('reports:office.handoverStatus'),
                      render: () => (
                        <Status tone="ok" label={t('reports:office.closed')} />
                      ),
                    },
                    {
                      key: 'open',
                      header: '',
                      render: (s) => (
                        <Button
                          variant="other"
                          size="sm"
                          onClick={() => select('pharmacyShift', s.id)}
                        >
                          {t('reports:toReceive.openPharmacyShift')}
                        </Button>
                      ),
                    },
                  ]}
                />
                <OfficeNote>{t('reports:office.pharmacyReadOnly')}</OfficeNote>
              </OfficeSection>
            ) : null}
          </div>
        </Popup>
      ) : null}
      {closingId && !receiving ? (
        <CashierShiftPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          closingId={closingId}
          canReceive={canReceive}
          onClose={() => select('closing', null)}
          onReceive={() => {
            setReceiving({ id: closingId, correction: false })
            select('closing', null)
          }}
          onCorrect={() => {
            setReceiving({ id: closingId, correction: true })
            select('closing', null)
          }}
        />
      ) : null}
      {pharmacyId ? (
        <PharmacyShiftPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          shiftId={pharmacyId}
          onClose={() => select('pharmacyShift', null)}
        />
      ) : null}
      {receiving ? (
        <CashReceiptDialogs
          hospitalCode={hospitalCode}
          clinic={clinic}
          closingId={receiving.id}
          correction={receiving.correction}
          staffId={actor?.activeStaffId ?? ''}
          deviceId={actor?.activeDeviceId}
          onClose={() => setReceiving(null)}
        />
      ) : null}
    </>
  )
}
