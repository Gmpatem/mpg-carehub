import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DayColumns, type DayColumnItem } from '@/components/shared/DayColumns'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { HomePage } from '@/components/shared/HomePage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { MoneyBar, type MoneyBarPart } from '@/components/shared/MoneyBar'
import { Rail, RailCard, RailSection } from '@/components/shared/Rail'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { YesCard } from '@/components/shared/YesCard'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useLiveBoardData } from '@/db/live'
import { usePendingOfficeDecisions } from '@/db/officeDecisions'
import { useReportsOverviewData, useStockChecksData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { staffRequestText } from '@/lib/staffRequestText'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { DirectorHomeView } from '@/features/reports/DirectorHomeView'
import { AccountantHomeView } from '@/features/reports/AccountantHomeView'
import { TreasurerHomeView } from '@/features/reports/TreasurerHomeView'
import {
  approveStaffRequestOp,
  confirmPriceListOp,
  keepStaffRequestOp,
  refusePriceListOp,
  refuseStaffRequestOp,
  undoStaffRequestOp,
} from '@/sync/officeDecisionsOps'

export interface OfficeHomeViewProps {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
  roles: readonly string[]
  isOnline?: boolean
  /** Optional "Waiting for your yes" cards rendered with YesCard (wired in #12/#13). */
  waitingYesNode?: React.ReactNode
}

function shortDayLabel(dateKey: string, lang: 'en' | 'fr'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!m) return dateKey
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt)
}

export function OfficeHomeView(props: OfficeHomeViewProps) {
  const ready = useI18nNamespaces(['home', 'settings'])
  if (!ready) return <LoadingRows rows={5} />
  if (
    props.roles.includes('treasurer') &&
    !props.roles.includes('admin') &&
    !props.roles.includes('accountant')
  )
    return <TreasurerHomeView {...props} />
  if (props.roles.includes('accountant') && !props.roles.includes('admin'))
    return <AccountantHomeView {...props} />
  if (props.roles.includes('admin')) return <DirectorHomeView {...props} />
  return <OfficeHomeContent {...props} />
}

function OfficeHomeContent({
  hospitalCode,
  clinic,
  todayDateKey,
  roles,
  waitingYesNode,
}: OfficeHomeViewProps) {
  const { t, i18n } = useTranslation(['home', 'auth', 'settings'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<{ activeStaffId?: string } | undefined>()
  const activeStaffId = outletCtx?.activeStaffId ?? ''
  const { submitting, runLocked } = useSubmitLock()

  const pendingDecisions = usePendingOfficeDecisions(
    hospitalCode,
    clinic.id,
    activeStaffId,
  )

  useEffect(() => {
    setHeader({ title: t('home:title'), flush: true })
    return () => setHeader(null)
  }, [setHeader, t])

  const { data, loading } = useReportsOverviewData(
    hospitalCode,
    clinic,
    todayDateKey,
  )
  const { data: stockChecksData } = useStockChecksData(hospitalCode, clinic.id)
  const { data: live } = useLiveBoardData(hospitalCode, clinic, todayDateKey)

  const isDirector = roles.includes('admin')
  const isTreasurer =
    roles.includes('treasurer') && !isDirector && !roles.includes('accountant')
  const isViewer =
    roles.includes('viewer') &&
    !isDirector &&
    !roles.includes('accountant') &&
    !roles.includes('treasurer')

  if (loading || !data) {
    return <LoadingRows rows={6} />
  }

  const currency = clinic.currency
  const diff = data.receivedToday - data.receivedYesterday
  const comparisonText =
    diff === 0
      ? t('home:sameAsYesterday')
      : diff > 0
        ? t('home:moreThanYesterday', {
            amount: formatMoney(diff, currency, lang, true),
          })
        : t('home:lessThanYesterday', {
            amount: formatMoney(Math.abs(diff), currency, lang, true),
          })

  const parts: MoneyBarPart[] = [
    {
      kind: 'cash',
      label: t('home:cash'),
      amount: data.todayByMethod.cash ?? 0,
      formattedAmount: formatMoney(
        data.todayByMethod.cash ?? 0,
        currency,
        lang,
      ),
    },
    {
      kind: 'mtn',
      label: t('home:mtnMomo'),
      amount: data.todayByMethod.mtn_momo ?? 0,
      formattedAmount: formatMoney(
        data.todayByMethod.mtn_momo ?? 0,
        currency,
        lang,
      ),
    },
    {
      kind: 'orange',
      label: t('home:orangeMoney'),
      amount: data.todayByMethod.orange_money ?? 0,
      formattedAmount: formatMoney(
        data.todayByMethod.orange_money ?? 0,
        currency,
        lang,
      ),
    },
  ]

  const dayItems: DayColumnItem[] = data.last7Days.map((d) => ({
    key: d.dateKey,
    dayLabel: shortDayLabel(d.dateKey, lang),
    amount: d.received,
    formattedAmount: formatMoney(d.received, currency, lang, true),
    isToday: d.dateKey === todayDateKey,
  }))

  const stockChecksCount = stockChecksData.toCheck.length
  const totalMissingPrices =
    data.unpricedGivenItemsCount + data.unpricedProductsCount

  const workingRows = live
    ? [
        ...live.cashier.people.map((p) => ({
          id: `cashier:${p.staffId}`,
          place: t('home:places.cashier'),
          ...p,
        })),
        ...live.pharmacy.people.map((p) => ({
          id: `pharmacy:${p.staffId}`,
          place: t('home:places.pharmacy'),
          ...p,
        })),
        ...live.store.people.map((p) => ({
          id: `store:${p.staffId}`,
          place: t('home:places.store'),
          ...p,
        })),
      ]
    : []

  const waitingCards: Array<{
    id: string
    title: string
    subtitle?: string
    badge?: number
    to: string
  }> = []
  if (data.cashToReceiveCount > 0 && !isViewer) {
    waitingCards.push({
      id: 'to-receive',
      title: t('home:cashToReceive'),
      subtitle: t('home:cashToReceiveDetail', {
        count: data.cashToReceiveCount,
        amount: formatMoney(data.cashToReceiveAmount, currency, lang, true),
      }),
      badge: data.cashToReceiveCount,
      to: 'reports/to-receive',
    })
  }
  if (stockChecksCount > 0 && !isTreasurer) {
    waitingCards.push({
      id: 'stock-checks',
      title: t('home:stockChecks'),
      badge: stockChecksCount,
      to: 'reports/stock-checks',
    })
  }
  if (totalMissingPrices > 0 && !isViewer) {
    waitingCards.push({
      id: 'missing-prices',
      title: t('home:missingPrices'),
      badge: totalMissingPrices,
      to: 'reports/missing-prices',
    })
  }
  if (data.openIssuesCount > 0) {
    waitingCards.push({
      id: 'issues',
      title: t('home:issuesToCheck'),
      badge: data.openIssuesCount,
      to: 'reports/issues',
    })
  }

  const checkListRows: Array<{
    id: string
    label: string
    count: number
    to: string
  }> = [
    ...(data.cashToReceiveCount > 0 && !isViewer
      ? [
          {
            id: 'cash',
            label: t('home:cashToReceive'),
            count: data.cashToReceiveCount,
            to: 'reports/to-receive',
          },
        ]
      : []),
    ...(stockChecksCount > 0
      ? [
          {
            id: 'sc',
            label: t('home:stockChecks'),
            count: stockChecksCount,
            to: 'reports/stock-checks',
          },
        ]
      : []),
    ...(totalMissingPrices > 0
      ? [
          {
            id: 'mp',
            label: t('home:missingPrices'),
            count: totalMissingPrices,
            to: 'reports/missing-prices',
          },
        ]
      : []),
    ...(data.openIssuesCount > 0
      ? [
          {
            id: 'iss',
            label: t('home:issuesToCheck'),
            count: data.openIssuesCount,
            to: 'reports/issues',
          },
        ]
      : []),
    ...(data.closingsWithDiffCount > 0
      ? [
          {
            id: 'diff',
            label: t('home:closingsWithDiff'),
            count: data.closingsWithDiffCount,
            to: 'reports/closings?diff=1',
          },
        ]
      : []),
    ...(data.stock.outOfStockCount > 0
      ? [
          {
            id: 'oos',
            label: t('home:outOfStock'),
            count: data.stock.outOfStockCount,
            to: 'reports/stock',
          },
        ]
      : []),
    ...(data.stock.lowCount > 0
      ? [
          {
            id: 'low',
            label: t('home:lowStock'),
            count: data.stock.lowCount,
            to: 'reports/stock',
          },
        ]
      : []),
    ...(data.stock.expiredProductCount > 0
      ? [
          {
            id: 'exp',
            label: t('home:expiredStock'),
            count: data.stock.expiredProductCount,
            to: 'reports/stock',
          },
        ]
      : []),
  ]

  const moneyBarNode = (
    <MoneyBar
      title={t('home:receivedToday')}
      totalText={formatMoney(data.receivedToday, currency, lang)}
      currency={currency}
      comparisonText={comparisonText}
      parts={parts}
    />
  )

  const whoIsWorkingNode = (
    <SectionCard title={t('home:whoIsWorking')}>
      {workingRows.length === 0 ? (
        <HelpText>{t('home:nobodyWorking')}</HelpText>
      ) : (
        <div className="flex flex-col gap-2">
          {workingRows.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-col">
                <BodyText weight="semibold">{p.name}</BodyText>
                <HelpText>{p.place}</HelpText>
              </div>
              <HelpText>
                {p.working
                  ? t('home:workingNow')
                  : t('home:lastAction', {
                      time: formatTime(p.lastActionAt, lang, clinic.time_zone),
                    })}
              </HelpText>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  )

  const yesCards: React.ReactNode[] = []
  if (pendingDecisions && !isViewer) {
    for (const pl of pendingDecisions.priceLists) {
      const cardTitle =
        pl.note === 'Queued from product edit'
          ? t('home:noteFromProductEdit')
          : pl.note === 'Queued from service edit'
            ? t('home:noteFromServiceEdit')
            : pl.note === 'Cash handover setting change'
              ? t('home:noteCashReceiverChange')
              : pl.note || t('home:waitingForYes')
      yesCards.push(
        <YesCard
          key={`pl:${pl.id}`}
          title={cardTitle}
          meta={`${pendingDecisions.staffById.get(pl.entered_by) ?? '—'}, ${formatDateTime(pl.entered_at, lang, clinic.time_zone)}`}
          priceChanges={pl.items
            .filter((it) => it.target_type !== 'cash_receiver')
            .map((it, idx) => ({
              id: `${pl.id}:${idx}`,
              name: it.name ?? it.target_type,
              oldPrice:
                it.old_price != null
                  ? formatMoney(it.old_price, currency, lang)
                  : '—',
              newPrice:
                it.new_price != null
                  ? formatMoney(it.new_price, currency, lang, true)
                  : '—',
            }))}
          yesLabel={t('home:yes')}
          noLabel={t('home:no')}
          large={isDirector}
          disabled={submitting}
          onYes={() => {
            void runLocked(async () => {
              await confirmPriceListOp({
                hospitalCode,
                clinicId: clinic.id,
                priceListId: pl.id,
                staffId: activeStaffId,
              })
              appFeedback.showToast({
                tone: 'ok',
                message: t('home:pricesConfirmed'),
              })
            })
          }}
          onNo={() => {
            void runLocked(async () => {
              await refusePriceListOp({
                hospitalCode,
                clinicId: clinic.id,
                priceListId: pl.id,
                reason: t('home:no'),
                staffId: activeStaffId,
              })
              appFeedback.showToast({
                tone: 'info',
                message: t('home:pricesRefused'),
              })
            })
          }}
        />,
      )
    }
    if (isDirector) {
      for (const sr of pendingDecisions.staffRequests) {
        const isAway = sr.status === 'approved_away'
        yesCards.push(
          <YesCard
            key={`sr:${sr.id}`}
            title={staffRequestText(t, sr, isAway ? 'awayTitle' : 'askTitle')}
            meta={`${pendingDecisions.staffById.get(sr.asked_by) ?? '—'}, ${formatDateTime(sr.asked_at, lang, clinic.time_zone)}`}
            yesLabel={isAway ? t('home:keep') : t('home:yes')}
            noLabel={isAway ? t('home:undo') : t('home:no')}
            large
            disabled={submitting}
            onYes={() => {
              void runLocked(async () => {
                if (isAway) {
                  await keepStaffRequestOp({
                    hospitalCode,
                    clinicId: clinic.id,
                    requestId: sr.id,
                    staffId: activeStaffId,
                  })
                } else {
                  await approveStaffRequestOp({
                    hospitalCode,
                    clinicId: clinic.id,
                    requestId: sr.id,
                    staffId: activeStaffId,
                  })
                }
                appFeedback.showToast({
                  tone: 'ok',
                  message: isAway
                    ? t('home:staffKept')
                    : sr.action === 'set_roles' || sr.action === 'deactivate'
                      ? t('settings:staffRequests.approvedDoneToast')
                      : t('settings:staffRequests.approvedToast', {
                          name: sr.full_name,
                        }),
                })
              })
            }}
            onNo={() => {
              void runLocked(async () => {
                if (isAway) {
                  await undoStaffRequestOp({
                    hospitalCode,
                    clinicId: clinic.id,
                    requestId: sr.id,
                    staffId: activeStaffId,
                  })
                } else {
                  await refuseStaffRequestOp({
                    hospitalCode,
                    clinicId: clinic.id,
                    requestId: sr.id,
                    staffId: activeStaffId,
                  })
                }
                appFeedback.showToast({
                  tone: 'info',
                  message: isAway
                    ? t(`settings:staffRequests.undoneToastFor.${sr.action}`, {
                        name: sr.full_name,
                      })
                    : t('home:staffRefused'),
                })
              })
            }}
          />,
        )
      }
    }
  }

  const waitingForYesSection = !isViewer ? (
    <SectionCard title={t('home:waitingForYes')}>
      {waitingYesNode ??
        (yesCards.length > 0 ? (
          <div className="flex flex-col gap-2">{yesCards}</div>
        ) : (
          <HelpText>{t('home:nothingWaitingYes')}</HelpText>
        ))}
    </SectionCard>
  ) : null

  const railNode = (
    <Rail>
      <RailSection title={t('home:waitingForYou')}>
        {waitingCards.length === 0 ? (
          <HelpText>{t('home:nothingToCheck')}</HelpText>
        ) : (
          waitingCards.map((c) => (
            <RailCard
              key={c.id}
              title={c.title}
              subtitle={c.subtitle}
              badge={c.badge}
              onClick={() => void navigate(hospitalPath(hospitalCode, c.to))}
            />
          ))
        )}
      </RailSection>

      {isDirector || isViewer ? (
        <RailSection title={t('home:last7Days')}>
          <DayColumns title="" days={dayItems} />
        </RailSection>
      ) : (
        <RailSection title={t('home:happeningNow')}>
          {workingRows.length === 0 ? (
            <HelpText>{t('home:nobodyWorking')}</HelpText>
          ) : (
            workingRows
              .slice(0, 6)
              .map((p) => (
                <RailCard
                  key={p.id}
                  title={p.name}
                  subtitle={`${p.place} · ${
                    p.working
                      ? t('home:workingNow')
                      : formatTime(p.lastActionAt, lang, clinic.time_zone)
                  }`}
                />
              ))
          )}
        </RailSection>
      )}
    </Rail>
  )

  return (
    <HomePage rail={railNode}>
      {isTreasurer ? (
        <>
          <SectionCard title={t('home:cashToReceive')}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <BodyText>
                {data.cashToReceiveCount > 0
                  ? t('home:cashToReceiveDetail', {
                      count: data.cashToReceiveCount,
                      amount: formatMoney(
                        data.cashToReceiveAmount,
                        currency,
                        lang,
                        true,
                      ),
                    })
                  : t('home:nothingToCheck')}
              </BodyText>
              <Button
                type="button"
                variant="main"
                onClick={() =>
                  void navigate(
                    hospitalPath(hospitalCode, 'reports/to-receive'),
                  )
                }
              >
                {t('home:openToReceive')}
              </Button>
            </div>
          </SectionCard>
          {moneyBarNode}
          <DayColumns title={t('home:last7Days')} days={dayItems} />
          {waitingForYesSection}
        </>
      ) : isDirector || isViewer ? (
        <>
          {moneyBarNode}
          {whoIsWorkingNode}
          {waitingForYesSection}
        </>
      ) : (
        <>
          {moneyBarNode}
          <DayColumns title={t('home:last7Days')} days={dayItems} />
          <SectionCard title={t('home:whatToCheck')}>
            {checkListRows.length === 0 ? (
              <HelpText>{t('home:nothingToCheck')}</HelpText>
            ) : (
              <div className="flex flex-col gap-2">
                {checkListRows.map((row) => (
                  <RailCard
                    key={row.id}
                    title={row.label}
                    badge={row.count}
                    onClick={() =>
                      void navigate(hospitalPath(hospitalCode, row.to))
                    }
                  />
                ))}
              </div>
            )}
          </SectionCard>
          {waitingForYesSection}
        </>
      )}
    </HomePage>
  )
}
