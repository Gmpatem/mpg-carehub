import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DataTable } from '@/components/shared/DataTable'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useCashRecordData, useToReceiveData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { CashierShiftPopup } from '@/features/reports/CashierShiftPopup'
import { CashReceiptDialogs } from '@/features/reports/CashReceiptDialogs'
import { PharmacyShiftPopup } from '@/features/reports/PharmacyShiftPopup'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { sumCountedCash } from '@/rules/officeReports'
import { canReceiveCashWithFallback } from '@/rules/permissions'

export function ToReceiveSection({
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
  const navigate = useNavigate()
  const actor = useOutletContext<{
    activeStaffId?: string
    activeStaffRoles?: string[]
    activeDeviceId?: string
  }>()
  const { data } = useToReceiveData(hospitalCode, clinic, todayDateKey)
  const { setHeading, setExportSpec } = useReportsLayoutContext()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [receiving, setReceiving] = useState<{
    id: string
    correction: boolean
  } | null>(null)
  const [pharmacyId, setPharmacyId] = useState<string | null>(null)
  const selected = useCashRecordData(hospitalCode, selectedId)
  useEffect(() => {
    setHeading(t('reports:toReceive.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])
  if (!data) return <LoadingRows rows={6} />
  const money = (amount: number) =>
    formatMoney(amount, clinic.currency, lang, true)
  const mayReceive = (cashier: string) =>
    cashier !== actor?.activeStaffId &&
    canReceiveCashWithFallback(
      actor?.activeStaffRoles ?? [],
      clinic.cash_handover_receiver,
      [...data.staffById.values()],
      cashier,
    )
  return (
    <>
      <div className="flex flex-col gap-5">
        <OfficeSection title={t('reports:toReceive.waitingHeading')}>
          <OfficeFigures
            items={[
              {
                id: 'cash',
                label: t('reports:office.cashCountedByCashiers'),
                value: money(sumCountedCash(data.waitingClosings)),
                detail: t('reports:office.waitingCount', {
                  count: data.waitingClosings.length,
                }),
              },
            ]}
          />
          <DataTable
            office
            rows={data.waitingClosings}
            onRowOpen={(row) => setSelectedId(row.id)}
            empty={<HelpText>{t('reports:toReceive.noneWaiting')}</HelpText>}
            columns={[
              {
                key: 'cashier',
                header: t('reports:office.cashierComputer'),
                render: (row) => (
                  <div>
                    <BodyText weight="semibold">
                      {data.staffById.get(row.cashier_id)?.full_name}
                    </BodyText>
                    <HelpText>
                      {data.deviceById.get(row.device_id)?.label}
                    </HelpText>
                  </div>
                ),
              },
              {
                key: 'period',
                header: t('reports:office.period'),
                render: (row) =>
                  `${formatTime(data.periodFromByClosing.get(row.id), lang, clinic.time_zone)} – ${formatTime(row.closed_at, lang, clinic.time_zone)}`,
              },
              {
                key: 'counted',
                header: t('reports:closings.cashCounted'),
                render: (row) => money(row.counted_cash),
              },
              {
                key: 'status',
                header: t('reports:office.handoverStatus'),
                render: () => (
                  <Status
                    tone="warn"
                    label={t('reports:closings.waitingHandover')}
                  />
                ),
              },
              {
                key: 'receive',
                header: '',
                render: (row) =>
                  mayReceive(row.cashier_id) ? (
                    <Button
                      variant="main"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        setReceiving({ id: row.id, correction: false })
                      }}
                    >
                      {t('reports:closings.receiveCash')}
                    </Button>
                  ) : (
                    <HelpText>
                      {t(
                        row.cashier_id === actor?.activeStaffId
                          ? 'reports:closings.selfReceiveHelp'
                          : 'reports:office.receiverRestricted',
                      )}
                    </HelpText>
                  ),
              },
            ]}
          />
        </OfficeSection>
        <OfficeSection
          title={t('reports:toReceive.dayReportsHeading')}
          action={
            <Button
              variant="link"
              onClick={() =>
                void navigate(hospitalPath(hospitalCode, 'reports/money'))
              }
            >
              {t('common:menu.dayReports')}
            </Button>
          }
        >
          <DataTable
            office
            rows={data.dayReports}
            onRowOpen={(row) =>
              void navigate(
                hospitalPath(
                  hospitalCode,
                  `reports/money?mode=day&date=${row.dayKey}`,
                ),
              )
            }
            columns={[
              {
                key: 'day',
                header: t('reports:toReceive.colDay'),
                render: (row) =>
                  formatDayMonthYear(`${row.dayKey}T12:00:00Z`, lang, 'UTC'),
              },
              ...clinic.payment_methods.map((method) => ({
                key: method,
                header: paymentMethodLabel(t, method),
                render: (row: (typeof data.dayReports)[number]) =>
                  money(row.receivedByMethod[method] ?? 0),
              })),
              {
                key: 'total',
                header: t('reports:money.colTotal'),
                render: (row) => (
                  <BodyText weight="bold" numeric>
                    {money(row.receivedTotal)}
                  </BodyText>
                ),
              },
              {
                key: 'open',
                header: t('reports:toReceive.colNotClosed'),
                render: (row) =>
                  row.unclosedPeopleCount ? (
                    <Status
                      tone="warn"
                      label={t('reports:office.openCount', {
                        count: row.unclosedPeopleCount,
                      })}
                    />
                  ) : (
                    '0'
                  ),
              },
            ]}
            footer={t('reports:office.paymentDateHelp')}
          />
        </OfficeSection>
        {clinic.modules.includes('pharmacy') ? (
          <OfficeSection title={t('reports:toReceive.pharmacyShiftsHeading')}>
            <DataTable
              office
              rows={data.pharmacyShifts}
              empty={
                <HelpText>{t('reports:toReceive.nonePharmacyShifts')}</HelpText>
              }
              columns={[
                {
                  key: 'name',
                  header: t('reports:office.pharmacist'),
                  render: (row) =>
                    data.staffById.get(row.pharmacist_id)?.full_name,
                },
                {
                  key: 'computer',
                  header: t('reports:closings.colComputer'),
                  render: (row) => data.deviceById.get(row.device_id)?.label,
                },
                {
                  key: 'period',
                  header: t('reports:office.period'),
                  render: (row) =>
                    `${formatTime(row.period_from, lang, clinic.time_zone)} – ${formatTime(row.closed_at, lang, clinic.time_zone)}`,
                },
                {
                  key: 'open',
                  header: '',
                  render: (row) => (
                    <Button
                      variant="other"
                      size="sm"
                      onClick={() => setPharmacyId(row.id)}
                    >
                      {t('reports:toReceive.openPharmacyShift')}
                    </Button>
                  ),
                },
              ]}
            />
          </OfficeSection>
        ) : null}
      </div>
      {selectedId && !receiving ? (
        <CashierShiftPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          closingId={selectedId}
          canReceive={Boolean(
            selected && mayReceive(selected.closing.cashier_id),
          )}
          onClose={() => setSelectedId(null)}
          onReceive={() => {
            setReceiving({ id: selectedId, correction: false })
            setSelectedId(null)
          }}
          onCorrect={() => {
            setReceiving({ id: selectedId, correction: true })
            setSelectedId(null)
          }}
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
      {pharmacyId ? (
        <PharmacyShiftPopup
          hospitalCode={hospitalCode}
          clinic={clinic}
          shiftId={pharmacyId}
          onClose={() => setPharmacyId(null)}
        />
      ) : null}
    </>
  )
}
