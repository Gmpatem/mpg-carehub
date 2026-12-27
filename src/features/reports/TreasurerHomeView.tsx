import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DayColumns } from '@/components/shared/DayColumns'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { MoneyBar, type MoneyBarPart } from '@/components/shared/MoneyBar'
import { Notice } from '@/components/shared/Notice'
import {
  OfficeDashboard,
  type DashboardRow,
} from '@/components/shared/OfficeDashboard'
import { Button } from '@/components/ui/button'
import { SharedIcon } from '@/components/shared/WorkspaceParts'
import { hospitalPath } from '@/config/hospital'
import { useDashboardActivity } from '@/db/dashboardActivity'
import { usePendingOfficeDecisions } from '@/db/officeDecisions'
import {
  useReportsOverviewData,
  useReportsStaffAndSyncMeta,
} from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { PriceApprovalPopup } from '@/features/reports/PriceApprovalPopup'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { treasurerPendingCash } from '@/rules/treasurerHome'

export function TreasurerHomeView({
  hospitalCode,
  clinic,
  todayDateKey,
  roles,
  isOnline,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  todayDateKey: string
  roles: readonly string[]
  isOnline?: boolean
}) {
  const { t, i18n } = useTranslation(['home', 'cashier', 'reports'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const context = useOutletContext<{ activeStaffId?: string } | undefined>()
  const staffId = context?.activeStaffId ?? ''
  const [reviewId, setReviewId] = useState<string | null>(null)
  const { data } = useReportsOverviewData(hospitalCode, clinic, todayDateKey)
  const decisions = usePendingOfficeDecisions(hospitalCode, clinic.id, staffId)
  const activity = useDashboardActivity(
    hospitalCode,
    clinic.id,
    todayDateKey,
    clinic.time_zone,
  )
  const meta = useReportsStaffAndSyncMeta(hospitalCode, clinic.id)
  const go = (path: string) => void navigate(hospitalPath(hospitalCode, path))
  const money = (amount: number) =>
    formatMoney(amount, clinic.currency, lang, true)

  useEffect(() => {
    setHeader({
      title: t('home:title'),
      flush: true,
      actions: (
        <Button
          variant="other"
          onClick={() =>
            void navigate(
              hospitalPath(hospitalCode, `reports/money?date=${todayDateKey}`),
            )
          }
        >
          <SharedIcon name="calendar" />
          {formatDayMonthYear(
            `${todayDateKey}T12:00:00Z`,
            lang,
            clinic.time_zone,
          )}
        </Button>
      ),
    })
    return () => setHeader(null)
  }, [
    setHeader,
    t,
    lang,
    clinic.time_zone,
    hospitalCode,
    todayDateKey,
    navigate,
  ])

  if (!data) return <LoadingRows rows={6} />

  const pending = treasurerPendingCash(
    data.waitingCashClosings,
    staffId,
    roles,
    clinic.cash_handover_receiver ?? 'accountant',
    data.activeStaff,
  )
  const enabled = new Set(clinic.modules)
  const attention: DashboardRow[] = []
  const prices = decisions?.priceLists.filter((p) => p.kind === 'prices') ?? []
  const receiverChanges =
    decisions?.priceLists.filter((p) => p.kind !== 'prices') ?? []
  if (enabled.has('settings') && prices.length)
    attention.push({
      id: 'prices',
      label: t('home:dashboard.pendingPrices'),
      detail: t('home:dashboard.catalogue'),
      badge: String(prices.length),
      onOpen: () => setReviewId(prices[0]!.id),
    })
  if (enabled.has('settings') && receiverChanges.length)
    attention.push({
      id: 'receiver',
      label: t('home:noteCashReceiverChange'),
      detail: t('home:waitingForYes'),
      badge: String(receiverChanges.length),
      onOpen: () => go('settings/prices'),
    })
  if (data.unpricedGivenItemsCount)
    attention.push({
      id: 'missing',
      label: t('home:missingPrices'),
      detail: t('home:dashboard.missingDetail'),
      badge: String(data.unpricedGivenItemsCount),
      onOpen: () => go('reports/missing-prices'),
    })
  if (data.openIssuesCount)
    attention.push({
      id: 'issues',
      label: t('home:issuesToCheck'),
      detail: t('home:dashboard.issuesDetail'),
      badge: String(data.openIssuesCount),
      onOpen: () => go('reports/issues'),
    })

  const methodKinds = {
    cash: 'cash',
    mtn_momo: 'mtn',
    orange_money: 'orange',
  } as const
  const parts: MoneyBarPart[] = clinic.payment_methods.map((method) => ({
    kind: methodKinds[method as keyof typeof methodKinds] ?? 'cash',
    label: t(`cashier:methods.${method}`, { defaultValue: method }),
    amount: data.todayByMethod[method] ?? 0,
    formattedAmount: money(data.todayByMethod[method] ?? 0),
  }))
  const knownActivity = (activity ?? []).filter(
    (a) => a.kind !== 'pharmacy_shift' || enabled.has('pharmacy'),
  )

  const reviewing = prices.find((p) => p.id === reviewId)
  return (
    <>
      <OfficeDashboard
        priority={{
          id: 'cash',
          label: t('home:dashboard.cashWaiting'),
          value: money(pending.amount),
          detail: pending.count
            ? t('home:dashboard.shiftsWaiting', { count: pending.count })
            : data.cashToReceiveCount
              ? t('home:dashboard.otherReceiver')
              : t('home:dashboard.noCashWaiting'),
          action: t('home:dashboard.reviewReceive'),
          canOpen: pending.count > 0,
          onOpen: () => go('reports/to-receive'),
        }}
        metrics={[
          {
            id: 'gross',
            label: t('home:receivedToday'),
            value: money(data.receivedToday),
            detail: t('home:dashboard.beforeRefunds'),
            onOpen: () => go(`reports/money?date=${todayDateKey}`),
          },
          {
            id: 'net',
            label: t('home:dashboard.netCollections'),
            value: money(data.netReceivedToday),
            detail: t('home:dashboard.afterRefunds', {
              amount: money(data.refundedToday),
            }),
            accent: true,
            onOpen: () => go(`reports/money?date=${todayDateKey}`),
          },
          {
            id: 'debts',
            label: t('home:owedByPatients'),
            value: money(data.debts.totalOwed),
            detail: t('home:dashboard.debtDetail', {
              count: data.debts.patientCount,
              older: data.debts.olderThan30DaysCount,
            }),
            onOpen: () => go('reports/debts'),
          },
        ]}
        collections={
          <DayColumns
            title={t('home:dashboard.collections')}
            description={t('home:dashboard.paymentDate', {
              currency: clinic.currency,
            })}
            locale={lang}
            variant="dashboard"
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
            onOpenDay={(date) => go(`reports/money?date=${date}`)}
          />
        }
        methods={
          <MoneyBar
            title={t('home:dashboard.paymentMethods')}
            totalText={money(data.receivedToday)}
            currency={clinic.currency}
            comparisonText={t('home:dashboard.grossToday')}
            parts={parts}
            variant="dashboard"
          />
        }
        attentionTitle={t('home:dashboard.needsAttention')}
        attention={attention}
        emptyAttention={t('home:nothingToCheck')}
        activityTitle={t('home:happeningNow')}
        activity={knownActivity.map((a) => ({
          id: a.id,
          label: a.computer,
          detail: t('home:dashboard.activityDetail', {
            staff: a.staff,
            action: t(`home:dashboard.activities.${a.kind}`, {
              defaultValue: t('home:dashboard.activities.payment'),
            }),
            time: formatTime(a.at, lang, clinic.time_zone),
          }),
          onOpen: () => go('reports/live'),
        }))}
        activityNote={t('home:dashboard.activityNote')}
        emptyActivity={t('home:dashboard.noActivity')}
        activityAction={t('reports:tabs.live')}
        onOpenActivity={() => go('reports/live')}
        notice={
          isOnline === false ? (
            <Notice
              tone="warn"
              title={t('reports:offlineTitle')}
              body={
                meta?.lastSyncAt
                  ? t('reports:offlineBody', {
                      time: formatTime(meta.lastSyncAt, lang, clinic.time_zone),
                    })
                  : t('reports:offlineNoSync')
              }
            />
          ) : undefined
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
    </>
  )
}
