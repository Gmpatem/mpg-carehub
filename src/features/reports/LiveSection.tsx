import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { ComputerCard } from '@/components/shared/ComputerCard'
import { DataTable } from '@/components/shared/DataTable'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { Popup } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useLiveBoardData, type LiveActionItem } from '@/db/live'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import {
  actionsForComputer,
  computerOpenMoney,
  isComputerSyncStale,
} from '@/rules/computerActivity'
import { shiftDateKey } from '@/rules/reports'
import {
  defaultDevicesServerFetcher,
  refreshDevicesFromServer,
} from '@/sync/devicesAdmin'

export function LiveSection({
  hospitalCode,
  clinic,
  activeStaffId,
  todayDateKey,
  isOnline,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  activeStaffId: string
  todayDateKey: string
  isOnline: boolean
}) {
  const { t, i18n } = useTranslation(['reports', 'auth', 'common'])
  const lang = i18n.language
  const navigate = useNavigate()
  const { setHeading, setExportSpec } = useReportsLayoutContext()
  const [dayKey, setDayKey] = useState(todayDateKey)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { data, loading } = useLiveBoardData(hospitalCode, clinic, dayKey)
  useEffect(() => {
    setHeading(t('reports:live.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])
  // The existing sync engine remains the sole recurring network loop.
  useEffect(() => {
    if (isOnline && clinic.id && activeStaffId)
      void refreshDevicesFromServer(
        hospitalCode,
        clinic.id,
        activeStaffId,
        defaultDevicesServerFetcher,
      )
  }, [isOnline, hospitalCode, clinic.id, activeStaffId])
  if (loading || !data) return <LoadingRows rows={6} />
  const money = (amount: number) =>
    formatMoney(amount, clinic.currency, lang, true)
  const actions = [
    ...data.cashier.actions,
    ...data.pharmacy.actions,
    ...data.store.actions,
  ]
  const enabled = (department: string) =>
    department === 'cashier' ||
    (department === 'pharmacy' && clinic.modules.includes('pharmacy')) ||
    (department === 'store' && clinic.modules.includes('inventory'))
  const devices = data.devices
    .filter(
      (device) =>
        enabled(device.department) && device.device_kind !== 'store_phone',
    )
    .sort(
      (a, b) =>
        ['cashier', 'pharmacy', 'store'].indexOf(a.department) -
          ['cashier', 'pharmacy', 'store'].indexOf(b.department) ||
        a.label.localeCompare(b.label),
    )
  const enabledActions = actions.filter((action) => enabled(action.place))
  const unknown = enabledActions.filter(
    (action) =>
      !action.deviceId ||
      !devices.some((device) => device.id === action.deviceId),
  )
  const selected = devices.find((device) => device.id === selectedId)
  const selectedActions = selected
    ? actionsForComputer(enabledActions, selected.id)
    : unknown
  const currentMoney = selected
    ? computerOpenMoney(data.openCash, selected.id)
    : null
  const describe = (a: LiveActionItem) =>
    t(`reports:live.actions.${a.kind}`, {
      count: a.quantity ?? 0,
      item: a.detail || t('reports:live.unit', { count: a.quantity ?? 0 }),
      qty: a.quantity ?? 0,
      method: a.method ? paymentMethodLabel(t, a.method) : '',
      receipt: a.receiptNumber ?? '',
      amount: a.amount == null ? '' : money(a.amount),
      detail: a.detail ? ` · ${a.detail}` : '',
      status: a.status
        ? t(`reports:live.requestStatuses.${a.status}`, {
            defaultValue: a.status,
          })
        : '',
    })
  const latest = selectedActions[0]
  const syncedStatus = (lastSeen: string) => (
    <Status
      tone={isComputerSyncStale(lastSeen, data.observedAt) ? 'warn' : 'ok'}
      label={t(
        isComputerSyncStale(lastSeen, data.observedAt)
          ? 'reports:office.staleSync'
          : 'reports:office.synced',
      )}
    />
  )
  const card = (device: (typeof devices)[number]) => {
    const recent = actionsForComputer(enabledActions, device.id)[0]
    const open =
      dayKey === todayDateKey &&
      data.openCash.some((row) => row.deviceId === device.id)
    return (
      <ComputerCard
        key={device.id}
        name={device.label}
        department={t(`auth:departments.${device.department}`)}
        status={syncedStatus(device.last_seen)}
        staff={recent?.staffName ?? t('reports:office.noSyncedActivity')}
        time={formatTime(
          recent?.at ?? device.last_seen,
          lang,
          clinic.time_zone,
        )}
        activity={
          open
            ? t('reports:office.shiftOpen')
            : actionsForComputer(enabledActions, device.id).some(
                  (action) => action.kind === 'closing',
                )
              ? t('reports:office.shiftClosed')
              : recent
                ? describe(recent)
                : t('reports:live.nothingToday')
        }
        detail={t('reports:office.lastSynced', {
          when: formatDateTime(device.last_seen, lang, clinic.time_zone),
        })}
        stale={isComputerSyncStale(device.last_seen, data.observedAt)}
        openLabel={t('reports:office.openActivity')}
        onOpen={() => setSelectedId(device.id)}
      />
    )
  }
  return (
    <>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end gap-2">
          <Button
            variant="other"
            onClick={() => setDayKey(shiftDateKey(dayKey, -1))}
          >
            {t('reports:money.prev')}
          </Button>
          <Field
            label={t('reports:live.dayLabel')}
            type="date"
            value={dayKey}
            onChange={(value) => {
              if (value && value <= todayDateKey) setDayKey(value)
            }}
          />
          <Button
            variant="other"
            disabled={dayKey >= todayDateKey}
            onClick={() => setDayKey(shiftDateKey(dayKey, 1))}
          >
            {t('reports:money.next')}
          </Button>
        </div>
        <OfficeSection
          title={t('reports:office.cashierComputers')}
          description={t('reports:office.registeredCount', {
            count: devices.filter((d) => d.department === 'cashier').length,
          })}
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {devices.filter((d) => d.department === 'cashier').map(card)}
          </div>
        </OfficeSection>
        {clinic.modules.includes('pharmacy') ||
        clinic.modules.includes('inventory') ? (
          <OfficeSection title={t('reports:office.pharmacyAndStore')}>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {devices.filter((d) => d.department !== 'cashier').map(card)}
            </div>
          </OfficeSection>
        ) : null}
        <OfficeNote>{t('reports:office.syncedRecordsOnly')}</OfficeNote>
        {unknown.length ? (
          <Button variant="other" onClick={() => setSelectedId('unassigned')}>
            {t('reports:office.unassignedActivity', { count: unknown.length })}
          </Button>
        ) : null}
        <OfficeSection card title={t('reports:office.departmentTotals')}>
          <div className="flex flex-wrap justify-between gap-3">
            <HelpText>
              {t('reports:live.places.cashier')}:{' '}
              {Object.entries(data.cashier.receivedByMethod)
                .map(
                  ([method, amount]) =>
                    `${paymentMethodLabel(t, method)} ${money(amount)}`,
                )
                .join(' · ')}
            </HelpText>
            {clinic.modules.includes('pharmacy') ? (
              <HelpText>
                {t('reports:live.dispensedCount', {
                  count: data.pharmacy.dispensedTodayCount,
                })}{' '}
                ·{' '}
                {t('reports:live.waitingCount', {
                  count: data.pharmacy.waitingBillsCount,
                })}
              </HelpText>
            ) : null}
            {clinic.modules.includes('inventory') ? (
              <HelpText>
                {t('reports:live.deliveriesCount', {
                  count: data.store.deliveriesTodayCount,
                })}{' '}
                ·{' '}
                {t('reports:live.openRequestsCount', {
                  count: data.store.openRequestsCount,
                })}
              </HelpText>
            ) : null}
          </div>
        </OfficeSection>
      </div>
      {selectedId ? (
        <Popup
          open
          size="report"
          title={selected?.label ?? t('reports:office.unassignedTitle')}
          subtitle={
            selected
              ? t('reports:office.lastSynced', {
                  when: formatDateTime(
                    selected.last_seen,
                    lang,
                    clinic.time_zone,
                  ),
                })
              : dayKey
          }
          closeLabel={t('common:actions.close')}
          onClose={() => setSelectedId(null)}
          footerStart={<HelpText>{dayKey}</HelpText>}
          footer={
            <Button variant="main" onClick={() => setSelectedId(null)}>
              {t('common:actions.close')}
            </Button>
          }
        >
          <div className="flex flex-col gap-5">
            {selected ? (
              syncedStatus(selected.last_seen)
            ) : (
              <OfficeNote>{t('reports:office.unassignedHelp')}</OfficeNote>
            )}
            {selected?.department === 'cashier' &&
            currentMoney &&
            dayKey === todayDateKey ? (
              <OfficeFigures
                items={[
                  {
                    id: 'cash',
                    label: t('reports:closings.cashExpected'),
                    value: money(currentMoney.cash),
                  },
                  {
                    id: 'other',
                    label: t('reports:office.mobileMoney'),
                    value: money(currentMoney.other),
                  },
                  {
                    id: 'action',
                    label: t('reports:office.lastAction'),
                    value: formatTime(latest?.at, lang, clinic.time_zone),
                  },
                ]}
              />
            ) : null}
            <OfficeSection title={t('reports:office.recentSyncedActivity')}>
              <DataTable
                office
                rows={selectedActions}
                pageSize={30}
                showMoreLabel={t('reports:live.showMore')}
                empty={<HelpText>{t('reports:live.nothingToday')}</HelpText>}
                columns={[
                  {
                    key: 'time',
                    header: t('reports:live.colTime'),
                    render: (row) => formatTime(row.at, lang, clinic.time_zone),
                  },
                  {
                    key: 'staff',
                    header: t('reports:live.colPerson'),
                    render: (row) => row.staffName,
                  },
                  {
                    key: 'activity',
                    header: t('reports:live.colWhat'),
                    render: describe,
                  },
                  {
                    key: 'amount',
                    header: t('reports:live.colAmount'),
                    render: (row) =>
                      row.amount == null
                        ? (row.quantity ?? '—')
                        : money(row.amount),
                  },
                  {
                    key: 'open',
                    header: '',
                    render: (row) =>
                      row.linkTo?.startsWith('reports/') ? (
                        <Button
                          variant="other"
                          size="sm"
                          onClick={() =>
                            void navigate(
                              hospitalPath(hospitalCode, row.linkTo!),
                            )
                          }
                        >
                          {t('reports:live.open')}
                        </Button>
                      ) : null,
                  },
                ]}
                footer={t('reports:office.computerEventsOnly')}
              />
            </OfficeSection>
          </div>
        </Popup>
      ) : null}
    </>
  )
}
