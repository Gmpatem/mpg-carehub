import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { DayColumns, type DayColumnItem } from '@/components/shared/DayColumns'
import { HomePage } from '@/components/shared/HomePage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { MoneyBar, type MoneyBarPart } from '@/components/shared/MoneyBar'
import { Rail, RailCard, RailSection } from '@/components/shared/Rail'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useLiveBoardData } from '@/db/live'
import { useReportsOverviewData, useStockChecksData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export interface OfficeHomeViewProps {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
  roles: readonly string[]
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
  const ready = useI18nNamespaces(['home'])
  if (!ready) return <LoadingRows rows={5} />
  return <OfficeHomeContent {...props} />
}

function OfficeHomeContent({
  hospitalCode,
  clinic,
  todayDateKey,
  roles,
  waitingYesNode,
}: OfficeHomeViewProps) {
  const { t, i18n } = useTranslation(['home'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()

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

  const waitingForYesSection = !isViewer ? (
    <SectionCard title={t('home:waitingForYes')}>
      {waitingYesNode ?? <HelpText>{t('home:nothingWaitingYes')}</HelpText>}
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
            workingRows.slice(0, 6).map((p) => (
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
