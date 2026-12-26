import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { DataTable } from '@/components/shared/DataTable'
import { Field } from '@/components/shared/Field'
import { InlineSelect } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import {
  useLiveBoardData,
  type LiveActionItem,
  type LivePlace,
} from '@/db/live'
import type { ClinicRecord } from '@/db/types'
import { useReportsLayoutContext } from '@/features/reports/reportsContext'
import { formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import {
  defaultDevicesServerFetcher,
  refreshDevicesFromServer,
} from '@/sync/devicesAdmin'
import { startSyncPollTimer } from '@/sync/mobileMoney'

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
  const { t, i18n } = useTranslation(['reports', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeading, setExportSpec } = useReportsLayoutContext()

  const [dayKey, setDayKey] = useState(todayDateKey)
  const [openPlace, setOpenPlace] = useState<LivePlace | null>(null)
  const [personFilter, setPersonFilter] = useState('')

  const hasPharmacy = (clinic.modules ?? []).includes('pharmacy')
  const { data, loading } = useLiveBoardData(hospitalCode, clinic, dayKey)

  useEffect(() => {
    setHeading(t('reports:live.title'))
    setExportSpec(null)
  }, [setHeading, setExportSpec, t])

  // Poll device last_seen once per minute while this page is open and visible.
  useEffect(() => {
    if (!isOnline || !clinic.id || !activeStaffId) return
    const poll = () => {
      if (document.visibilityState === 'visible') {
        void refreshDevicesFromServer(
          hospitalCode,
          clinic.id,
          activeStaffId,
          defaultDevicesServerFetcher,
        )
      }
    }
    poll()
    return startSyncPollTimer(60_000, poll)
  }, [isOnline, hospitalCode, clinic.id, activeStaffId])

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const timeZone = clinic.time_zone
  const describeAction = (a: LiveActionItem): string => {
    const methodLabel = a.method ? paymentMethodLabel(t, a.method) : ''
    const amountLabel =
      a.amount !== undefined && a.amount !== null
        ? formatMoney(a.amount, clinic.currency, lang, true)
        : ''
    const statusLabel = a.status
      ? t(`reports:live.requestStatuses.${a.status}`, {
          defaultValue: a.status,
        })
      : ''
    const qty = a.quantity ?? 0
    const isItemMove = a.kind === 'dispense' || a.kind === 'return'
    const itemLabel = isItemMove
      ? a.detail || t('reports:live.unit', { count: qty })
      : ''
    return t(`reports:live.actions.${a.kind}`, {
      count: qty,
      item: itemLabel,
      method: methodLabel,
      receipt: a.receiptNumber ?? '',
      amount: amountLabel,
      qty,
      detail: a.detail ? ` — ${a.detail}` : '',
      status: statusLabel,
    })
  }

  const renderActionRow = (a: LiveActionItem) => (
    <div
      key={a.id}
      className="flex flex-wrap items-center justify-between gap-2 py-1"
    >
      <div className="flex flex-col gap-0.5">
        <BodyText>
          {formatTime(a.at, lang, timeZone)} · {a.staffName} ·{' '}
          {describeAction(a)}
        </BodyText>
      </div>
      <div className="flex items-center gap-2">
        {a.amount !== undefined && a.amount !== null ? (
          <Money amount={a.amount} currency={clinic.currency} locale={lang} />
        ) : null}
        {a.linkTo ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void navigate(hospitalPath(hospitalCode, a.linkTo!))}
          >
            {t('reports:live.open')}
          </Button>
        ) : null}
      </div>
    </div>
  )

  if (openPlace) {
    const placeActions = (
      openPlace === 'cashier'
        ? data.cashier.actions
        : openPlace === 'pharmacy'
          ? data.pharmacy.actions
          : data.store.actions
    ).filter((a) => !personFilter || a.staffId === personFilter)

    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <Button
            type="button"
            variant="other"
            onClick={() => {
              setOpenPlace(null)
              setPersonFilter('')
            }}
          >
            {t('reports:live.back')}
          </Button>
          <div className="max-w-xs">
            <Field
              label={t('reports:live.dayLabel')}
              type="date"
              value={dayKey}
              onChange={setDayKey}
            />
          </div>
          <InlineSelect
            ariaLabel={t('reports:live.personFilter')}
            value={personFilter}
            onChange={setPersonFilter}
            options={[
              { value: '', label: t('reports:live.allPeople') },
              ...data.staffList.map((s) => ({
                value: s.id,
                name: s.name,
                label: s.name,
              })),
            ]}
          />
        </div>
        <SectionCard title={t(`reports:live.places.${openPlace}`)}>
          {placeActions.length === 0 ? (
            <HelpText>{t('reports:live.nothingToday')}</HelpText>
          ) : (
            <DataTable
              mobileCards
              pageSize={50}
              showMoreLabel={t('reports:live.showMore')}
              rows={placeActions}
              columns={[
                {
                  key: 'time',
                  header: t('reports:live.colTime'),
                  render: (a) => formatTime(a.at, lang, timeZone),
                },
                {
                  key: 'person',
                  header: t('reports:live.colPerson'),
                  render: (a) => a.staffName,
                },
                {
                  key: 'what',
                  header: t('reports:live.colWhat'),
                  render: (a) => describeAction(a),
                },
                {
                  key: 'value',
                  header: t('reports:live.colAmount'),
                  align: 'right',
                  render: (a) =>
                    a.amount !== undefined && a.amount !== null ? (
                      <Money
                        amount={a.amount}
                        currency={clinic.currency}
                        locale={lang}
                      />
                    ) : a.quantity !== undefined && a.quantity !== null ? (
                      a.quantity
                    ) : (
                      '—'
                    ),
                },
                {
                  key: 'open',
                  header: '',
                  align: 'right',
                  render: (a) =>
                    a.linkTo ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void navigate(hospitalPath(hospitalCode, a.linkTo!))
                        }
                      >
                        {t('reports:live.open')}
                      </Button>
                    ) : null,
                },
              ]}
            />
          )}
        </SectionCard>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {data.disconnectedDevices.map((d) => (
        <Notice
          key={d.id}
          tone="warn"
          title={t('reports:live.notConnected', {
            device: d.label,
            time: formatTime(d.lastSeen, lang, timeZone),
          })}
        />
      ))}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard title={t('reports:live.places.cashier')}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              {Object.entries(data.cashier.receivedByMethod).map(([m, amt]) => (
                <HelpText key={m}>
                  {paymentMethodLabel(t, m)}:{' '}
                  <Money
                    amount={amt}
                    currency={clinic.currency}
                    locale={lang}
                  />
                </HelpText>
              ))}
            </div>
            <HelpText>
              {t('reports:live.waitingPayment', {
                count: data.cashier.waitingBillsCount,
              })}
            </HelpText>
            {data.cashier.openShifts.map((s) => (
              <HelpText key={s.key}>
                {t('reports:live.openShiftSince', {
                  name: s.name,
                  device: s.deviceLabel,
                  time: formatTime(s.since, lang, timeZone),
                })}
              </HelpText>
            ))}
            <div className="flex flex-wrap gap-2">
              {data.cashier.people.map((p) => (
                <Status
                  key={p.staffId}
                  tone={p.working ? 'ok' : 'info'}
                  label={
                    p.working
                      ? `${p.name} · ${t('reports:live.working')}`
                      : `${p.name} · ${t('reports:live.lastAction', { time: formatTime(p.lastActionAt, lang, timeZone) })}`
                  }
                />
              ))}
            </div>
            {data.cashier.actions.length === 0 ? (
              <HelpText>{t('reports:live.nothingToday')}</HelpText>
            ) : (
              <div className="flex flex-col gap-1">
                {data.cashier.actions.slice(0, 5).map(renderActionRow)}
              </div>
            )}
            <Button
              type="button"
              variant="other"
              onClick={() => setOpenPlace('cashier')}
            >
              {t('reports:live.open')}
            </Button>
          </div>
        </SectionCard>

        {hasPharmacy ? (
          <SectionCard title={t('reports:live.places.pharmacy')}>
            <div className="flex flex-col gap-3">
              <HelpText>
                {[
                  t('reports:live.dispensedCount', {
                    count: data.pharmacy.dispensedTodayCount,
                  }),
                  t('reports:live.waitingCount', {
                    count: data.pharmacy.waitingBillsCount,
                  }),
                  t('reports:live.openRequestsCount', {
                    count: data.pharmacy.openRequestsCount,
                  }),
                ].join(' · ')}
              </HelpText>
              <div className="flex flex-wrap gap-2">
                {data.pharmacy.people.map((p) => (
                  <Status
                    key={p.staffId}
                    tone={p.working ? 'ok' : 'info'}
                    label={
                      p.working
                        ? `${p.name} · ${t('reports:live.working')}`
                        : `${p.name} · ${t('reports:live.lastAction', { time: formatTime(p.lastActionAt, lang, timeZone) })}`
                    }
                  />
                ))}
              </div>
              {data.pharmacy.actions.length === 0 ? (
                <HelpText>{t('reports:live.nothingToday')}</HelpText>
              ) : (
                <div className="flex flex-col gap-1">
                  {data.pharmacy.actions.slice(0, 5).map(renderActionRow)}
                </div>
              )}
              <Button
                type="button"
                variant="other"
                onClick={() => setOpenPlace('pharmacy')}
              >
                {t('reports:live.open')}
              </Button>
            </div>
          </SectionCard>
        ) : null}

        {hasPharmacy ? (
          <SectionCard title={t('reports:live.places.store')}>
            <div className="flex flex-col gap-3">
              <HelpText>
                {[
                  t('reports:live.deliveriesCount', {
                    count: data.store.deliveriesTodayCount,
                  }),
                  t('reports:live.sendOutsCount', {
                    count: data.store.sendOutsTodayCount,
                  }),
                  t('reports:live.openRequestsCount', {
                    count: data.store.openRequestsCount,
                  }),
                  t('reports:live.unconfirmedCount', {
                    count: data.store.unconfirmedTransfersCount,
                  }),
                ].join(' · ')}
              </HelpText>
              <div className="flex flex-wrap gap-2">
                {data.store.people.map((p) => (
                  <Status
                    key={p.staffId}
                    tone={p.working ? 'ok' : 'info'}
                    label={
                      p.working
                        ? `${p.name} · ${t('reports:live.working')}`
                        : `${p.name} · ${t('reports:live.lastAction', { time: formatTime(p.lastActionAt, lang, timeZone) })}`
                    }
                  />
                ))}
              </div>
              {data.store.actions.length === 0 ? (
                <HelpText>{t('reports:live.nothingToday')}</HelpText>
              ) : (
                <div className="flex flex-col gap-1">
                  {data.store.actions.slice(0, 5).map(renderActionRow)}
                </div>
              )}
              <Button
                type="button"
                variant="other"
                onClick={() => setOpenPlace('store')}
              >
                {t('reports:live.open')}
              </Button>
            </div>
          </SectionCard>
        ) : null}
      </div>
    </div>
  )
}
