import { appFeedback } from '@/components/shared/FeedbackHost'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { OfficeExecutive } from '@/components/shared/OfficeExecutive'
import { OfficeQueue } from '@/components/shared/OfficeQueue'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeLinks } from '@/components/shared/OfficeLinks'
import { OfficeDecisionPopup } from '@/components/shared/OfficeDecisionPopup'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { DayColumns } from '@/components/shared/DayColumns'
import { MoneyBar, type MoneyBarPart } from '@/components/shared/MoneyBar'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { usePendingOfficeDecisions } from '@/db/officeDecisions'
import { useReportsOverviewData, useStockChecksData } from '@/db/reports'
import { useLiveBoardData } from '@/db/live'
import { formatDateTime, formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import {
  staffDecisionWords,
  staffDecisionToast,
  staffRequestText,
} from '@/lib/staffRequestText'
import { useAppHeader } from '@/lib/appHeaderContext'
import { directorOverview } from '@/rules/directorHome'
import { useStaffDecision } from '@/sync/useStaffDecision'
import { PriceApprovalPopup } from '@/features/reports/PriceApprovalPopup'
import type { OfficeHomeViewProps } from '@/features/reports/OfficeHomeView'

export function DirectorHomeView({
  hospitalCode,
  clinic,
  todayDateKey,
  isOnline,
}: OfficeHomeViewProps) {
  const { t, i18n } = useTranslation(['home', 'common', 'settings', 'auth'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const context = useOutletContext<{ activeStaffId?: string }>()
  const staffId = context?.activeStaffId ?? ''
  const { data } = useReportsOverviewData(hospitalCode, clinic, todayDateKey)
  const { data: checks } = useStockChecksData(hospitalCode, clinic.id)
  const { data: live } = useLiveBoardData(hospitalCode, clinic, todayDateKey)
  const decisions = usePendingOfficeDecisions(hospitalCode, clinic.id, staffId)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [requestId, setRequestId] = useState<string | null>(null)
  const staffDecision = useStaffDecision(
    hospitalCode,
    clinic.id,
    staffId,
    (request, positive) => {
      appFeedback.showToast({
        tone: 'ok',
        message: staffDecisionToast(t, request, positive),
      })
      setRequestId(null)
    },
  )
  useEffect(() => {
    setHeader({ title: t('home:title'), flush: true })
    return () => setHeader(null)
  }, [setHeader, t])
  const go = (path: string) => void navigate(hospitalPath(hospitalCode, path))
  const money = (value: number, currency = true) =>
    formatMoney(value, clinic.currency, lang, currency)
  if (!data) return <LoadingRows rows={6} />
  const summary = directorOverview(
    data.receivedToday,
    data.receivedYesterday,
    data.unpricedGivenItemsCount,
    data.unpricedProductsCount,
  )
  const comparison = t(
    summary.difference === 0
      ? 'home:sameAsYesterday'
      : summary.difference > 0
        ? 'home:moreThanYesterday'
        : 'home:lessThanYesterday',
    { amount: money(summary.comparisonAmount) },
  )
  const methods: MoneyBarPart[] = clinic.payment_methods.map((method) => ({
    kind:
      method === 'mtn_momo'
        ? 'mtn'
        : method === 'orange_money'
          ? 'orange'
          : 'cash',
    label:
      method === 'cash'
        ? t('home:cash')
        : method === 'mtn_momo'
          ? t('home:mtnMomo')
          : method === 'orange_money'
            ? t('home:orangeMoney')
            : method,
    amount: data.todayByMethod[method] ?? 0,
    formattedAmount: money(data.todayByMethod[method] ?? 0),
  }))
  const enabled = new Set(clinic.modules)
  const priceRows = enabled.has('settings')
    ? (decisions?.priceLists ?? []).toSorted((a, b) =>
        b.entered_at.localeCompare(a.entered_at),
      )
    : []
  const staffRows = enabled.has('settings')
    ? (decisions?.staffRequests ?? []).toSorted((a, b) =>
        a.asked_at.localeCompare(b.asked_at),
      )
    : []
  const queuePrices = [
    priceRows.find((list) => list.kind === 'prices'),
    priceRows.find((list) => list.kind === 'cash_receiver'),
  ].filter((list) => list !== undefined)
  const queueStaff = [
    staffRows.find((row) => row.status === 'waiting'),
    staffRows.find((row) => row.status === 'approved_away'),
  ].filter((row) => row !== undefined)
  const reviewing = priceRows.find((list) => list.id === reviewId)
  const request = staffRows.find((row) => row.id === requestId)
  const working = live
    ? [
        ...live.cashier.people.map((person) => ({
          ...person,
          id: `cashier:${person.staffId}`,
          place: t('home:places.cashier'),
        })),
        ...(enabled.has('pharmacy')
          ? live.pharmacy.people.map((person) => ({
              ...person,
              id: `pharmacy:${person.staffId}`,
              place: t('home:places.pharmacy'),
            }))
          : []),
        ...(enabled.has('inventory')
          ? live.store.people.map((person) => ({
              ...person,
              id: `store:${person.staffId}`,
              place: t('home:places.store'),
            }))
          : []),
      ].filter((person) => person.working)
    : []
  const attention = [
    {
      id: 'issues',
      label: t('home:issuesToCheck'),
      value: data.openIssuesCount,
      onOpen: () => go('reports/issues'),
    },
    ...(enabled.has('inventory')
      ? [
          {
            id: 'checks',
            label: t('home:stockChecks'),
            value: checks.toCheck.length,
            onOpen: () => go('reports/stock-checks'),
          },
        ]
      : []),
    ...(enabled.has('settings')
      ? [
          {
            id: 'missing',
            label: t('home:missingPrices'),
            value: summary.missingPrices,
            onOpen: () => go('reports/missing-prices'),
          },
        ]
      : []),
    ...(clinic.cash_handover_enabled
      ? [
          {
            id: 'cash',
            label: t('home:cashToReceive'),
            value: t('home:cashToReceiveDetail', {
              count: data.cashToReceiveCount,
              amount: money(data.cashToReceiveAmount),
            }),
            onOpen: () => go('reports/closings'),
          },
        ]
      : []),
  ]
  return (
    <>
      <OfficeExecutive
        title={t('home:director.greeting', {
          name: decisions?.staffById.get(staffId) ?? t('auth:roles.admin'),
        })}
        description={formatDayMonthYear(
          `${todayDateKey}T12:00:00Z`,
          lang,
          clinic.time_zone,
        )}
        action={
          <Button
            variant="other"
            onClick={() => go(`reports/money?date=${todayDateKey}`)}
          >
            {t('common:menu.dayReports')}
          </Button>
        }
        notice={
          isOnline === false ? (
            <Notice
              tone="warn"
              title={t('home:director.offline')}
              body={t('home:dashboard.activityNote')}
            />
          ) : undefined
        }
        financial={
          <OfficeSection card className="h-full">
            <MoneyBar
              variant="executive"
              title={t('home:receivedToday')}
              totalText={money(data.receivedToday, false)}
              currency={clinic.currency}
              comparisonText={comparison}
              parts={methods}
            />
          </OfficeSection>
        }
        chart={
          <DayColumns
            title={t('home:last7Days')}
            description={t('home:dashboard.paymentDate', {
              currency: clinic.currency,
            })}
            locale={lang}
            variant="dashboard"
            shortPlot
            days={data.last7Days.map((day) => ({
              key: day.dateKey,
              dayLabel: new Intl.DateTimeFormat(lang, {
                weekday: 'short',
                timeZone: 'UTC',
              }).format(new Date(`${day.dateKey}T12:00:00Z`)),
              amount: day.received,
              accessibleAmount: money(day.received),
              formattedAmount: new Intl.NumberFormat(lang, {
                notation: 'compact',
                maximumFractionDigits: 0,
              }).format(day.received),
              isToday: day.dateKey === todayDateKey,
            }))}
            onOpenDay={(day) => go(`reports/money?date=${day}`)}
          />
        }
        decisions={
          <OfficeSection card title={t('home:director.decisions')}>
            <OfficeQueue
              empty={t('home:nothingWaitingYes')}
              rows={[
                ...queuePrices.map((list) => ({
                  id: list.id,
                  label:
                    list.kind === 'cash_receiver'
                      ? t('settings:priceLists.cashReceiverTitle')
                      : t('home:dashboard.pendingPrices'),
                  detail: t('home:director.priceDetail', {
                    count: list.items.length,
                    name: decisions?.staffById.get(list.entered_by) ?? '—',
                    time: formatTime(list.entered_at, lang, clinic.time_zone),
                  }),
                  action: t('settings:director.review'),
                  onOpen: () => setReviewId(list.id),
                })),
                ...queueStaff.map((row) => ({
                  id: row.id,
                  label:
                    row.status === 'approved_away'
                      ? t('settings:staffRequests.awayHeading')
                      : t('settings:director.reviewRequest'),
                  detail: staffRequestText(
                    t,
                    row,
                    row.status === 'approved_away' ? 'awayTitle' : 'askTitle',
                  ),
                  action: t('settings:director.review'),
                  onOpen: () => setRequestId(row.id),
                })),
              ]}
            />
          </OfficeSection>
        }
        people={
          <OfficeSection
            card
            title={t('home:whoIsWorking')}
            action={
              <Button variant="other" onClick={() => go('reports/live')}>
                {t('common:menu.live')}
              </Button>
            }
          >
            <OfficeQueue
              empty={t('home:nobodyWorking')}
              rows={working.map((person) => ({
                id: person.id,
                label: person.name,
                detail: `${person.place} · ${formatTime(person.lastActionAt, lang, clinic.time_zone)}`,
                status: t('home:workingNow'),
                action: t('common:menu.live'),
                onOpen: () => go('reports/live'),
              }))}
            />
          </OfficeSection>
        }
        attention={
          <OfficeLinks
            horizontal
            title={t('home:dashboard.needsAttention')}
            items={attention}
          />
        }
      />
      {reviewing ? (
        <PriceApprovalPopup
          key={reviewing.id}
          hospitalCode={hospitalCode}
          clinic={clinic}
          staffId={staffId}
          list={reviewing}
          enteredBy={decisions?.staffById.get(reviewing.entered_by) ?? '—'}
          onClose={() => setReviewId(null)}
        />
      ) : null}
      {request ? (
        <OfficeDecisionPopup
          key={request.id}
          {...staffDecisionWords(
            t,
            request,
            decisions?.staffById.get(
              request.status === 'approved_away'
                ? (request.decided_by ?? request.asked_by)
                : request.asked_by,
            ) ?? '—',
            formatDateTime(
              request.status === 'approved_away'
                ? (request.decided_at ?? request.asked_at)
                : request.asked_at,
              lang,
              clinic.time_zone,
            ),
          )}
          busy={staffDecision.submitting}
          error={
            staffDecision.failed ? t('settings:office.saveFailed') : undefined
          }
          onClose={() => {
            if (!staffDecision.submitting) {
              staffDecision.clearFailure()
              setRequestId(null)
            }
          }}
          onPositive={() => staffDecision.decide(request, true)}
          onNegative={() => staffDecision.decide(request, false)}
        />
      ) : null}
    </>
  )
}
