import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pager } from '@/components/shared/Pager'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Segment } from '@/components/shared/Segment'
import { Status } from '@/components/shared/Status'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  PanelTitle,
  SharedIcon,
  UnderlineTabs,
  WsPlainSelect,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { UnfinishedBillDraftInfo } from '@/db/billDrafts'
import type {
  CashierSearchPatientHit,
  CashierSearchBillHit,
  CashierSearchReceiptHit,
  CashierTodayBillRow,
} from '@/db/cashier'
import { formatDayMonthRecent, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'

export type QueueTab = 'to_pay' | 'recent'
export type QueueSort = 'newest' | 'oldest'
export type SearchTab = 'bills' | 'patients' | 'receipts'

export interface BillingQueuePanelProps {
  currency: string
  timeZone?: string | null
  toPayRows: readonly CashierTodayBillRow[]
  recentRows: readonly CashierTodayBillRow[]
  unfinishedDrafts: readonly UnfinishedBillDraftInfo[]
  selectedVisitId: string
  activeTab: QueueTab
  onTabChange: (tab: QueueTab) => void
  sort: QueueSort
  onSortChange: (sort: QueueSort) => void
  query: string
  onQueryChange: (q: string) => void
  searchPatients: readonly CashierSearchPatientHit[]
  searchBills: readonly CashierSearchBillHit[]
  searchReceipts: readonly CashierSearchReceiptHit[]
  searchLoading: boolean
  loading: boolean
  onSelectBill: (visitId: string) => void
  onSelectDraft: (visitId: string) => void
  onSelectPatient: (patientId: string) => void
  className?: string
}

/** Used until the first row is on the page and can be measured. */
const QUEUE_ROW_HEIGHT = 86

/** Nothing on the bill and nothing paid is not the same as Paid. */
const isEmptyBill = ({ totals }: CashierTodayBillRow) =>
  totals.total === 0 && totals.paid === 0 && totals.missing_prices === 0

export function BillingQueuePanel({
  currency,
  timeZone,
  toPayRows,
  recentRows,
  unfinishedDrafts,
  selectedVisitId,
  activeTab,
  onTabChange,
  sort,
  onSortChange,
  query,
  onQueryChange,
  searchPatients,
  searchBills,
  searchReceipts,
  searchLoading,
  loading,
  onSelectBill,
  onSelectDraft,
  onSelectPatient,
  className,
}: BillingQueuePanelProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language
  const [page, setPage] = useState(0)
  /** Null until a person picks a tab: the first one with a result opens. */
  const [chosenSearchTab, setChosenSearchTab] = useState<SearchTab | null>(null)
  const [rowsPerPage, setRowsPerPage] = useState(6)
  const bodyContainerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = bodyContainerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const h = el.clientHeight
      if (h <= 0) return
      const row = el.querySelector<HTMLElement>('[role="listitem"]')
      const rowHeight = row?.offsetHeight || QUEUE_ROW_HEIGHT
      setRowsPerPage(Math.max(3, Math.floor(h / rowHeight)))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const sortedToPay = useMemo(() => {
    // A bill with typed rows stands at the top as not finished.
    const unfinished = new Set(unfinishedDrafts.map((d) => d.visitId))
    const list = toPayRows.filter((r) => !unfinished.has(r.visit_id))
    list.sort((a, b) =>
      sort === 'newest'
        ? b.totals.last_activity_at.localeCompare(a.totals.last_activity_at)
        : a.totals.last_activity_at.localeCompare(b.totals.last_activity_at),
    )
    return list
  }, [toPayRows, unfinishedDrafts, sort])

  const sortedRecent = useMemo(() => {
    const list = [...recentRows]
    list.sort((a, b) =>
      sort === 'newest'
        ? b.totals.last_activity_at.localeCompare(a.totals.last_activity_at)
        : a.totals.last_activity_at.localeCompare(b.totals.last_activity_at),
    )
    return list
  }, [recentRows, sort])

  const trimmedQuery = query.trim()
  const isSearching = trimmedQuery.length > 0

  type CombinedQueueEntry =
    | { kind: 'draft'; draft: UnfinishedBillDraftInfo }
    | { kind: 'bill'; row: CashierTodayBillRow }

  const activeEntries = useMemo<CombinedQueueEntry[]>(() => {
    if (activeTab === 'to_pay') {
      return [
        ...unfinishedDrafts.map((draft) => ({ kind: 'draft' as const, draft })),
        ...sortedToPay.map((row) => ({ kind: 'bill' as const, row })),
      ]
    }
    return sortedRecent.map((row) => ({ kind: 'bill' as const, row }))
  }, [activeTab, unfinishedDrafts, sortedToPay, sortedRecent])

  const totalCount = activeEntries.length
  const totalPages = Math.max(1, Math.ceil(totalCount / rowsPerPage))
  const safePage = Math.min(page, totalPages - 1)
  const pageStart = safePage * rowsPerPage
  const visibleEntries = activeEntries.slice(pageStart, pageStart + rowsPerPage)

  const searchReceiptsOnly = useMemo(
    () => searchReceipts.filter((hit) => hit.payment !== null),
    [searchReceipts],
  )

  const searchTab: SearchTab =
    chosenSearchTab ??
    (searchBills.length === 0 && searchPatients.length > 0
      ? 'patients'
      : 'bills')

  const badgeForRow = (row: CashierTodayBillRow) => {
    if (row.visit.is_emergency) {
      return { tone: 'bad' as const, label: t('cashier:status.emergency') }
    }
    if (row.totals.missing_prices > 0) {
      return { tone: 'warn' as const, label: t('cashier:status.price_needed') }
    }
    if (row.has_waiting_payment_request) {
      return {
        tone: 'warn' as const,
        label: t('cashier:bill.mobileMoney.waitingBadge'),
      }
    }
    if (isEmptyBill(row)) return null
    if (row.totals.balance <= 0) {
      return { tone: 'ok' as const, label: t('cashier:status.paid') }
    }
    if (row.totals.paid > 0) {
      return { tone: 'warn' as const, label: t('cashier:status.part_paid') }
    }
    return { tone: 'unpaid' as const, label: t('cashier:status.unpaid') }
  }

  return (
    <WorkspacePanel
      slot="ws-queue"
      dividerRight
      ariaLabel={t('cashier:ws.billingQueue')}
      className={className}
      headClassName="flex min-h-panel-head items-center justify-between gap-2 px-5"
      bodyClassName="overflow-hidden"
      footClassName="flex min-h-panel-foot flex-col justify-center px-5 py-2"
      head={
        <>
          <PanelTitle>{t('cashier:ws.billingQueue')}</PanelTitle>
          <WsText tone="quiet">{t('cashier:ws.today')}</WsText>
        </>
      }
      bar={
        <div className="flex flex-col gap-2.5 px-4 pt-4 pb-1">
          <WsSearchInput
            ref={searchInputRef}
            value={query}
            ariaLabel={t('cashier:ws.queueSearchPlaceholder')}
            placeholder={t('cashier:ws.queueSearchPlaceholder')}
            clearLabel={t('common:actions.close')}
            onChange={(val) => {
              onQueryChange(val)
              setPage(0)
              if (!val.trim()) setChosenSearchTab(null)
            }}
            onClear={() => {
              onQueryChange('')
              setChosenSearchTab(null)
              searchInputRef.current?.focus()
            }}
            onEscape={() => onQueryChange('')}
            active={isSearching}
          />

          {isSearching ? (
            <Segment<SearchTab>
              ariaLabel={t('cashier:ws.billingQueue')}
              value={searchTab}
              onChange={setChosenSearchTab}
              options={[
                {
                  value: 'bills',
                  label: t('cashier:ws.tabBills'),
                  badge: searchBills.length,
                },
                {
                  value: 'patients',
                  label: t('cashier:ws.tabPatients'),
                  badge: searchPatients.length,
                },
                {
                  value: 'receipts',
                  label: t('cashier:ws.tabReceipts'),
                  badge: searchReceiptsOnly.length,
                },
              ]}
            />
          ) : (
            <>
              <UnderlineTabs<QueueTab>
                ariaLabel={t('cashier:ws.billingQueue')}
                value={activeTab}
                onChange={(next) => {
                  onTabChange(next)
                  setPage(0)
                }}
                options={[
                  {
                    value: 'to_pay',
                    label: t('cashier:ws.tabToPay'),
                    badge: sortedToPay.length + unfinishedDrafts.length,
                  },
                  {
                    value: 'recent',
                    label: t('cashier:ws.tabRecent'),
                  },
                ]}
              />

              <WsPlainSelect<QueueSort>
                ariaLabel={t('cashier:ws.sortLabel')}
                value={sort}
                onChange={(next) => {
                  onSortChange(next)
                  setPage(0)
                }}
                options={[
                  {
                    value: 'newest',
                    label: t('cashier:ws.mostRecentFirst'),
                  },
                  { value: 'oldest', label: t('cashier:ws.oldestFirst') },
                ]}
              />
            </>
          )}
        </div>
      }
      foot={
        isSearching ? (
          <WsText size="label" tone="quiet">
            {t('cashier:queue.selectPrompt')}
          </WsText>
        ) : (
          <Pager
            summary={t('cashier:ws.pagerSummary', {
              shown: visibleEntries.length,
              total: totalCount,
            })}
            hasPrev={safePage > 0}
            hasNext={safePage < totalPages - 1}
            onPrev={() => setPage((p) => Math.max(0, p - 1))}
            onNext={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            prevLabel={t('cashier:ws.pagerPrev')}
            nextLabel={t('cashier:ws.pagerNext')}
          />
        )
      }
    >
      <div ref={bodyContainerRef} className="h-full overflow-y-auto">
        {isSearching ? (
          searchLoading ? (
            <div className="px-4 py-6 flex justify-center">
              <WsText tone="quiet">{'...'}</WsText>
            </div>
          ) : searchTab === 'bills' ? (
            searchBills.length === 0 ? (
              <div className="px-4 py-8 flex justify-center">
                <WsText tone="quiet" center>
                  {t('cashier:noSearchMatches', { query: trimmedQuery })}
                </WsText>
              </div>
            ) : (
              <RowList inset ariaLabel={t('cashier:ws.tabBills')}>
                {searchBills.map((hit) => {
                  const balance = hit.totals?.balance ?? 0
                  const statusLabel =
                    balance <= 0
                      ? t('cashier:status.paid')
                      : (hit.totals?.paid ?? 0) > 0
                        ? t('cashier:status.part_paid')
                        : t('cashier:status.unpaid')
                  return (
                    <RowListItem
                      card
                      key={hit.visit.id}
                      selected={selectedVisitId === hit.visit.id}
                      onClick={() => onSelectBill(hit.visit.id)}
                    >
                      <div className="min-w-0 flex-1 flex flex-col gap-2">
                        <WsText size="item" weight="bold" truncate>
                          {hit.visit.is_walk_in
                            ? hit.visit.buyer_name ||
                              t('cashier:status.walk_in')
                            : hit.patient?.full_name || hit.visit.visit_number}
                        </WsText>
                        <WsText size="label" tone="quiet" truncate>
                          {hit.visit.visit_number} ·{' '}
                          {formatDayMonthRecent(
                            hit.visit.opened_at,
                            lang,
                            timeZone,
                          )}{' '}
                          · {statusLabel}
                        </WsText>
                      </div>
                      <WsText weight="bold" numeric>
                        {formatMoney(
                          balance > 0 ? balance : (hit.totals?.total ?? 0),
                          currency,
                          lang,
                          true,
                        )}
                      </WsText>
                      <SharedIcon name="chevron-right" />
                    </RowListItem>
                  )
                })}
              </RowList>
            )
          ) : searchTab === 'patients' ? (
            searchPatients.length === 0 ? (
              <div className="px-4 py-8 flex justify-center">
                <WsText tone="quiet" center>
                  {t('cashier:noSearchMatches', { query: trimmedQuery })}
                </WsText>
              </div>
            ) : (
              <RowList inset ariaLabel={t('cashier:ws.tabPatients')}>
                {searchPatients.map((hit) => (
                  <RowListItem
                    card
                    key={hit.patient.id}
                    onClick={() => onSelectPatient(hit.patient.id)}
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-2">
                      <WsText size="item" weight="bold" truncate>
                        {hit.patient.full_name}
                      </WsText>
                      <WsText size="label" tone="quiet" truncate>
                        {hit.patient.patient_number}
                        {hit.patient.phone ? ` · ${hit.patient.phone}` : ''}
                      </WsText>
                    </div>
                    <WsText
                      weight="bold"
                      numeric
                      tone={hit.balance > 0 ? 'debt' : 'quiet'}
                    >
                      {formatMoney(hit.balance, currency, lang, true)}
                    </WsText>
                    <SharedIcon name="chevron-right" />
                  </RowListItem>
                ))}
              </RowList>
            )
          ) : searchReceiptsOnly.length === 0 ? (
            <div className="px-4 py-8 flex justify-center">
              <WsText tone="quiet" center>
                {t('cashier:noSearchMatches', { query: trimmedQuery })}
              </WsText>
            </div>
          ) : (
            <RowList inset ariaLabel={t('cashier:ws.tabReceipts')}>
              {searchReceiptsOnly.map((hit) => {
                const pay = hit.payment!
                return (
                  <RowListItem
                    card
                    key={pay.id}
                    selected={selectedVisitId === hit.visit.id}
                    onClick={() => onSelectBill(hit.visit.id)}
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-2">
                      <WsText size="item" weight="bold" truncate>
                        {pay.receipt_number}
                      </WsText>
                      <WsText size="label" tone="quiet" truncate>
                        {hit.visit.is_walk_in
                          ? hit.visit.buyer_name || t('cashier:status.walk_in')
                          : hit.patient?.full_name ||
                            hit.visit.visit_number}{' '}
                        · {formatDayMonthRecent(pay.taken_at, lang, timeZone)}
                      </WsText>
                    </div>
                    <WsText weight="bold" numeric>
                      {formatMoney(pay.amount, currency, lang, true)}
                    </WsText>
                  </RowListItem>
                )
              })}
            </RowList>
          )
        ) : loading ? (
          <div className="px-4 py-8 flex justify-center">
            <WsText tone="quiet">{'...'}</WsText>
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="px-4 py-8 flex justify-center">
            <WsText tone="quiet" center>
              {t('cashier:queue.nothingWaits')}
            </WsText>
          </div>
        ) : (
          <RowList inset ariaLabel={t('cashier:ws.billingQueue')}>
            {visibleEntries.map((entry) => {
              if (entry.kind === 'draft') {
                const d = entry.draft
                return (
                  <RowListItem
                    card
                    key={d.draftKey}
                    onClick={() => onSelectDraft(d.visitId)}
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-2">
                      <WsText size="item" weight="bold" truncate>
                        {d.isWalkIn
                          ? d.label || t('cashier:status.walk_in')
                          : d.label || t('cashier:newBill')}
                      </WsText>
                      <WsText size="label" tone="quiet" numeric truncate>
                        {formatTime(d.updatedAt, lang, timeZone)}
                      </WsText>
                    </div>
                    <Status tone="warn" label={t('cashier:ws.notFinished')} />
                  </RowListItem>
                )
              }
              const row = entry.row
              const badge = badgeForRow(row)
              const name = row.visit.is_walk_in
                ? row.visit.buyer_name || t('cashier:status.walk_in')
                : row.patient?.is_unknown_patient
                  ? t('cashier:newPatient.unknownPatient')
                  : row.patient?.full_name || row.visit.visit_number
              const refNum =
                activeTab === 'recent' &&
                row.totals.balance <= 0 &&
                row.receipt_number
                  ? row.receipt_number
                  : row.visit.visit_number
              const displayAmount =
                row.totals.balance > 0 ? row.totals.balance : row.totals.total
              return (
                <RowListItem
                  card
                  key={row.visit_id}
                  selected={selectedVisitId === row.visit_id}
                  onClick={() => onSelectBill(row.visit_id)}
                >
                  <div className="min-w-0 flex-1 flex flex-col gap-2">
                    <WsText size="item" weight="bold" truncate>
                      {name}
                    </WsText>
                    <WsText size="label" tone="quiet" numeric truncate>
                      {refNum} ·{' '}
                      {formatTime(row.totals.last_activity_at, lang, timeZone)}
                    </WsText>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <WsText
                      size="item"
                      weight="bold"
                      tone={row.totals.balance > 0 ? 'ink' : 'quiet'}
                      numeric
                    >
                      {isEmptyBill(row)
                        ? t('cashier:status.no_items')
                        : formatMoney(displayAmount, currency, lang, true)}
                    </WsText>
                    {badge ? (
                      <Status tone={badge.tone} label={badge.label} />
                    ) : null}
                  </div>
                </RowListItem>
              )
            })}
          </RowList>
        )}
      </div>
    </WorkspacePanel>
  )
}
