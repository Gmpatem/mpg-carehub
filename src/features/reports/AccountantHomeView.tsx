import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext } from 'react-router'
import { DayColumns } from '@/components/shared/DayColumns'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeLinks } from '@/components/shared/OfficeLinks'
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
  useStockChecksData,
} from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { PriceApprovalPopup } from '@/features/reports/PriceApprovalPopup'
import { useI18nNamespaces } from '@/i18n'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDayMonthYear, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { treasurerPendingCash } from '@/rules/treasurerHome'

export function AccountantHomeView({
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
  const wordsReady = useI18nNamespaces(['reports', 'cashier'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const context = useOutletContext<{ activeStaffId?: string } | undefined>()
  const staffId = context?.activeStaffId ?? ''
  const [reviewId, setReviewId] = useState<string | null>(null)
  const { data } = useReportsOverviewData(hospitalCode, clinic, todayDateKey)
  const { data: stockChecks } = useStockChecksData(hospitalCode, clinic.id)
  const decisions = usePendingOfficeDecisions(hospitalCode, clinic.id, staffId)
  const activity = useDashboardActivity(
    hospitalCode,
    clinic.id,
    todayDateKey,
    clinic.time_zone,
    clinic.modules.includes('inventory'),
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

  if (!data || !wordsReady) return <LoadingRows rows={6} />

  const pending = treasurerPendingCash(
    data.waitingCashClosings,
    staffId,
    roles,
    clinic.cash_handover_receiver ?? 'accountant',
    data.activeStaff,
  )
  const enabled = new Set(clinic.modules)
  const attention: DashboardRow[] = []
  if (pending.count > 0)
    attention.push({
      id: 'cash',
      label: t('home:cashToReceive'),
      detail: money(pending.amount),
      badge: String(pending.count),
      onOpen: () => go('reports/to-receive'),
    })
  if (data.closingsWithDiffCount)
    attention.push({
      id: 'differences',
      label: t('home:accountant.shiftDifferences'),
      detail: t('home:accountant.thisMonth'),
      badge: String(data.closingsWithDiffCount),
      onOpen: () => go('reports/closings?diff=1'),
    })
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

  const knownActivity = (activity ?? []).filter(
    (a) => a.kind !== 'pharmacy_shift' || enabled.has('pharmacy'),
  )

  const reviewing = prices.find((p) => p.id === reviewId)
  return (
    <>
      <OfficeDashboard
        priority={
          enabled.has('inventory')
            ? {
                id: 'checks',
                label: t('home:accountant.pendingChecks'),
                value: String(
                  enabled.has('inventory') ? stockChecks.toCheck.length : 0,
                ),
                detail: t('home:accountant.checksHelp'),
                action: t('home:accountant.reviewChecks'),
                canOpen:
                  enabled.has('inventory') && stockChecks.toCheck.length > 0,
                onOpen: () => go('reports/stock-checks'),
              }
            : {
                id: 'collections',
                label: t('home:receivedToday'),
                value: money(data.receivedToday),
                detail: t('home:dashboard.beforeRefunds'),
                action: t('common:menu.dayReports'),
                canOpen: true,
                onOpen: () => go(`reports/money?date=${todayDateKey}`),
              }
        }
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
          ...(enabled.has('inventory')
            ? [
                {
                  id: 'stock',
                  label: t('home:accountant.inventoryValue'),
                  value: money(data.stock.stockValue),
                  detail: t('home:accountant.recordedCosts'),
                  onOpen: () => go('reports/stock'),
                },
              ]
            : []),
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
          enabled.has('inventory') ? (
            <OfficeLinks
              title={t('home:accountant.inventoryAlerts')}
              items={
                enabled.has('inventory')
                  ? [
                      {
                        id: 'out_of_stock',
                        label: t('home:accountant.outOfStock'),
                        value: data.stock.outOfStockCount,
                        onOpen: () => go('reports/stock?filter=out_of_stock'),
                      },
                      {
                        id: 'low',
                        label: t('home:accountant.lowStock'),
                        value: data.stock.lowCount,
                        onOpen: () => go('reports/stock?filter=low'),
                      },
                      {
                        id: 'expired',
                        label: t('home:accountant.expired'),
                        value: data.stock.expiredProductCount,
                        onOpen: () => go('reports/stock?filter=expired'),
                      },
                      {
                        id: 'expiring',
                        label: t('home:accountant.expiring'),
                        value: data.stock.expiringCount,
                        onOpen: () => go('reports/stock?filter=expiring'),
                      },
                    ]
                  : []
              }
            />
          ) : null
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
        activityAction={t('common:menu.activity')}
        onOpenActivity={() => go('reports/activity')}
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
