import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { ActionBar } from '@/components/shared/ActionBar'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { QueueList, type QueueListGroup } from '@/components/shared/QueueList'
import { QueuePage } from '@/components/shared/QueuePage'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { Tabs } from '@/components/shared/Tabs'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  findLatestOpenVisitForPatient,
  findProductOptionByBarcode,
  useBillDetail,
  useCashierSearch,
  useCashierTodayBills,
  useUnfinishedBillDrafts,
  type CashierSearchPatientHit,
  type CashierSearchReceiptHit,
  type CashierTodayBillRow,
  type CatalogBillItemOption,
} from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  billStatusTone,
  paymentMethodLabel,
} from '@/features/cashier/cashierFormat'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDate, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { openVisitOp } from '@/sync/cashierOps'

interface CashierOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeDeviceId?: string
}

export function CashierHomeView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<CashierOutletContext | undefined>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) setFallbackStaffId(staff.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [activeTab, setActiveTab] = useState<'to_pay' | 'paid'>('to_pay')
  const [selectedVisitId, setSelectedVisitId] = useState<string>('')
  const [isPhoneWidth, setIsPhoneWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  )
  useEffect(() => {
    const onResize = () => setIsPhoneWidth(window.innerWidth < 768)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const [preferredMethod, setPreferredMethod] = useState<string>('cash')
  const [query, setQuery] = useState('')
  const [printBlankKey, setPrintBlankKey] = useState<number | null>(null)
  const [scannedWalkIn, setScannedWalkIn] =
    useState<CatalogBillItemOption | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const { rows: todayRows, loading: todayLoading } = useCashierTodayBills(
    normalizedCode,
    clinicId,
    timeZone,
  )
  const unfinishedDrafts = useUnfinishedBillDrafts(normalizedCode, staffId)
  const searchData = useCashierSearch(normalizedCode, clinicId, query, timeZone)

  const paymentMethods = clinic?.payment_methods ?? [
    'cash',
    'mtn_momo',
    'orange_money',
  ]

  const goNewBill = useCallback(() => {
    navigate(`${hospitalPath(normalizedCode, 'patients/new')}?mode=bill`)
  }, [navigate, normalizedCode])

  useEffect(() => {
    setHeader({
      title: t('cashier:title'),
      flush: true,
      actions: (
        <>
          <Button
            type="button"
            variant="other"
            size="sm"
            onClick={() => setPrintBlankKey(Date.now())}
          >
            {t('cashier:printBlankForms')}
          </Button>
          <Button
            type="button"
            variant="main"
            size="sm"
            shortcut="F2"
            onClick={goNewBill}
          >
            {t('cashier:newBill')}
          </Button>
        </>
      ),
    })
  }, [setHeader, t, goNewBill])

  const openPatientBill = useCallback(
    async (patientId: string) => {
      if (!clinicId) return
      const existing = await findLatestOpenVisitForPatient(
        normalizedCode,
        patientId,
        timeZone,
      )
      if (existing) {
        navigate(hospitalPath(normalizedCode, `cashier/bill/${existing.id}`))
        return
      }
      const newVisitId = crypto.randomUUID()
      navigate(hospitalPath(normalizedCode, `cashier/bill/${newVisitId}`), {
        state: {
          pendingVisit: {
            patient_id: patientId,
            is_walk_in: false,
            buyer_name: null,
            is_emergency: false,
          },
        },
      })
    },
    [clinicId, normalizedCode, timeZone, navigate],
  )

  const { toPayRows, paidRows } = useMemo(() => {
    const unpaid: CashierTodayBillRow[] = []
    const paid: CashierTodayBillRow[] = []
    for (const r of todayRows) {
      if (
        r.totals.balance > 0 ||
        r.totals.missing_prices > 0 ||
        r.has_waiting_payment_request
      ) {
        unpaid.push(r)
      } else {
        paid.push(r)
      }
    }
    return { toPayRows: unpaid, paidRows: paid }
  }, [todayRows])

  const activeRows = activeTab === 'to_pay' ? toPayRows : paidRows
  const effectiveVisitId = useMemo(() => {
    if (query.trim().length > 0) return ''
    if (
      selectedVisitId &&
      activeRows.some((r) => r.visit_id === selectedVisitId)
    ) {
      return selectedVisitId
    }
    // On phone width, open the list first instead of auto-opening the first bill
    if (isPhoneWidth) return ''
    return activeRows[0]?.visit_id ?? ''
  }, [query, selectedVisitId, activeRows, isPhoneWidth])

  const { data: openBillRaw } = useBillDetail(
    normalizedCode,
    clinicId,
    effectiveVisitId || null,
  )
  const openBill =
    openBillRaw && openBillRaw.visit && openBillRaw.totals
      ? {
          ...openBillRaw,
          visit: openBillRaw.visit,
          totals: openBillRaw.totals,
        }
      : null

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault()
        goNewBill()
      } else if (
        event.key === 'F4' &&
        effectiveVisitId &&
        openBill &&
        openBill.totals.balance > 0
      ) {
        event.preventDefault()
        navigate(
          hospitalPath(normalizedCode, `cashier/bill/${effectiveVisitId}`),
          { state: { openTakePayment: true, preferredMethod } },
        )
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    goNewBill,
    effectiveVisitId,
    openBill,
    navigate,
    normalizedCode,
    preferredMethod,
  ])

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductOptionByBarcode(
          normalizedCode,
          clinicId,
          event.code,
        ).then((opt) => {
          if (!opt) {
            appFeedback.showScan({
              kind: 'bad',
              title: t('cashier:scan.unknownBarcode', { code: event.code }),
            })
            return
          }
          setScannedWalkIn(opt)
        })
      },
    })
  }, [clinicId, normalizedCode, t])

  const handleConfirmWalkInScan = () => {
    if (!scannedWalkIn || !clinicId) return
    const opt = scannedWalkIn
    void runLocked(async () => {
      const opened = await openVisitOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        patientId: null,
        isWalkIn: true,
        items: [
          {
            id: crypto.randomUUID(),
            kind: 'product',
            service_id: null,
            product_id: opt.productId,
            name: opt.name,
            unit_name: opt.unitName,
            unit_size: opt.unitSize,
            quantity: 1,
            unit_price: opt.price,
            amount: opt.price,
            given_at: null,
          },
        ],
      })
      setScannedWalkIn(null)
      navigate(hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`))
    })
  }

  const rowToQueueItem = (row: CashierTodayBillRow) => {
    const name = row.visit.is_walk_in
      ? row.visit.buyer_name || t('cashier:status.walk_in')
      : row.patient?.is_unknown_patient
        ? t('cashier:unknownPatient')
        : row.patient?.full_name || row.visit.visit_number
    const number =
      row.receipt_number ||
      row.patient?.patient_number ||
      row.visit.visit_number
    const subtitle = row.visit.is_walk_in
      ? `${number}, ${t('cashier:status.walk_in')}`
      : number
    const statusLabel = row.visit.is_emergency
      ? t('cashier:status.emergency')
      : row.totals.missing_prices > 0
        ? t('cashier:status.price_needed')
        : row.has_waiting_payment_request
          ? t('cashier:mobileMoney.waitingBadge')
          : row.totals.balance > 0
            ? formatMoney(row.totals.balance, currency, lang, false)
            : t('cashier:status.paid')
    const statusTone: 'ok' | 'warn' | 'bad' | 'info' = row.visit.is_emergency
      ? 'bad'
      : row.totals.missing_prices > 0 || row.has_waiting_payment_request
        ? 'warn'
        : row.totals.balance > 0
          ? 'warn'
          : 'ok'

    return {
      id: row.visit_id,
      name,
      time: formatTime(row.totals.last_activity_at, lang, timeZone),
      subtitle,
      statusLabel,
      statusTone,
    }
  }

  const queueGroups: QueueListGroup[] =
    activeTab === 'to_pay'
      ? [
          {
            id: 'waiting',
            label: t('cashier:queue.groupWaiting'),
            count: toPayRows.length,
            items: toPayRows.map(rowToQueueItem),
          },
        ]
      : [
          {
            id: 'paid',
            label: t('cashier:queue.groupPaid'),
            count: paidRows.length,
            items: paidRows.map(rowToQueueItem),
          },
        ]

  const receiptHitColumns: readonly DataTableColumn<
    CashierSearchReceiptHit & { id: string }
  >[] = [
    {
      key: 'receipt',
      header: t('cashier:columns.receipt'),
      render: (r) => r.payment?.receipt_number ?? r.visit.visit_number,
    },
    {
      key: 'patient',
      header: t('cashier:columns.patient'),
      render: (r) =>
        r.visit.is_walk_in
          ? t('cashier:status.walk_in')
          : r.patient?.full_name || r.visit.visit_number,
    },
    {
      key: 'method',
      header: t('cashier:columns.method'),
      render: (r) =>
        r.payment ? paymentMethodLabel(t, r.payment.method) : '—',
    },
    {
      key: 'amount',
      header: t('cashier:columns.amount'),
      align: 'right',
      render: (r) =>
        r.payment ? (
          <Money amount={r.payment.amount} currency={currency} locale={lang} />
        ) : (
          '—'
        ),
    },
    {
      key: 'date',
      header: t('cashier:columns.date'),
      render: (r) =>
        formatDate(r.payment?.taken_at ?? r.visit.opened_at, lang, timeZone),
    },
  ]

  const patientHitColumns: readonly DataTableColumn<
    CashierSearchPatientHit & { id: string }
  >[] = [
    {
      key: 'name',
      header: t('cashier:columns.patient'),
      render: (p) => p.patient.full_name,
    },
    {
      key: 'number',
      header: t('cashier:columns.number'),
      render: (p) => p.patient.patient_number,
    },
    {
      key: 'phone',
      header: t('patients:fields.phone', { defaultValue: 'Phone' }),
      render: (p) => p.patient.phone || '—',
    },
    {
      key: 'balance',
      header: t('cashier:columns.balance'),
      align: 'right',
      render: (p) => (
        <Money amount={p.balance} currency={currency} locale={lang} />
      ),
    },
  ]

  const unfinishedNotices =
    unfinishedDrafts.length > 0 ? (
      <div className="flex flex-col gap-2">
        {unfinishedDrafts.map((draft) => {
          const title = draft.isWalkIn
            ? t('cashier:unfinishedWalkInNotice', { count: draft.itemCount })
            : t('cashier:unfinishedBillNotice', {
                name: draft.label || '—',
                count: draft.itemCount,
              })
          return (
            <Notice
              key={draft.draftKey}
              tone="warn"
              title={title}
              action={
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => {
                      const screen = draft.draftKey.slice(
                        draft.draftKey.indexOf(':') + 1,
                      )
                      void clearPersonDraft(normalizedCode, staffId, screen)
                    }}
                  >
                    {t('cashier:discardDraft')}
                  </Button>
                  <Button
                    type="button"
                    variant="main"
                    size="sm"
                    onClick={() =>
                      navigate(
                        hospitalPath(
                          normalizedCode,
                          `cashier/bill/${draft.visitId}`,
                        ),
                      )
                    }
                  >
                    {t('cashier:openBill')}
                  </Button>
                </div>
              }
            />
          )
        })}
      </div>
    ) : null

  const queueElement = (
    <QueueList
      ariaLabel={t('cashier:title')}
      tabs={
        <Tabs
          ariaLabel={t('cashier:title')}
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: 'to_pay',
              label: t('cashier:queue.tabToPay'),
              badge: toPayRows.length,
            },
            {
              value: 'paid',
              label: t('cashier:queue.tabPaidToday'),
            },
          ]}
        />
      }
      search={
        <SearchBox
          label={t('cashier:title')}
          placeholder={t('cashier:searchPlaceholder')}
          value={query}
          onChange={setQuery}
          results={[]}
          emptyText=""
          onSelect={() => undefined}
          autoFocus
          clearOnSelect={false}
        />
      }
      groups={query.trim().length > 0 ? [] : queueGroups}
      selectedId={effectiveVisitId}
      onSelect={(id) => {
        setSelectedVisitId(id)
      }}
      emptyMessage={
        query.trim().length > 0
          ? ''
          : todayLoading
            ? undefined
            : t('cashier:queue.nothingWaits')
      }
    />
  )

  const openBillStatus = openBill
    ? openBill.totals.missing_prices > 0
      ? {
          tone: 'warn' as const,
          key: 'price_needed',
        }
      : {
          tone: billStatusTone(openBill.totals.status),
          key: openBill.totals.status,
        }
    : null

  return (
    <>
      <QueuePage
        queue={queueElement}
        hasSelection={Boolean(effectiveVisitId) || query.trim().length > 0}
        backLabel={t('cashier:queue.backToList')}
        onBack={() => {
          setQuery('')
          setSelectedVisitId('')
        }}
        actionBar={
          query.trim().length === 0 && effectiveVisitId && openBill ? (
            <ActionBar
              help={
                openBill.totals.missing_prices > 0
                  ? t('cashier:queue.priceMissingHelp')
                  : openBill.totals.balance > 0
                    ? t('cashier:queue.takePaymentHelp')
                    : t('cashier:queue.paidHelp')
              }
              actions={
                <>
                  <Button
                    type="button"
                    variant="other"
                    onClick={() =>
                      navigate(
                        hospitalPath(
                          normalizedCode,
                          `cashier/bill/${effectiveVisitId}`,
                        ),
                      )
                    }
                  >
                    {t('cashier:openBill')}
                  </Button>
                  {openBill.totals.balance > 0 ? (
                    <Button
                      type="button"
                      variant="main"
                      size="lg"
                      shortcut="F4"
                      onClick={() =>
                        navigate(
                          hospitalPath(
                            normalizedCode,
                            `cashier/bill/${effectiveVisitId}`,
                          ),
                          {
                            state: {
                              openTakePayment: true,
                              preferredMethod,
                            },
                          },
                        )
                      }
                    >
                      {t('cashier:bill.takePayment')}
                    </Button>
                  ) : null}
                </>
              }
            />
          ) : undefined
        }
      >
        {query.trim().length > 0 ? (
          <div className="flex flex-col gap-4">
            {searchData.receipts.length > 0 ? (
              <SectionCard title={t('cashier:searchResultsReceipts')}>
                <DataTable
                  columns={receiptHitColumns}
                  rows={searchData.receipts.map((r) => ({
                    ...r,
                    id: r.payment ? r.payment.id : `visit:${r.visit.id}`,
                  }))}
                  onRowOpen={(row) =>
                    navigate(
                      hospitalPath(
                        normalizedCode,
                        `cashier/bill/${row.visit.id}`,
                      ),
                    )
                  }
                />
              </SectionCard>
            ) : null}
            {searchData.patients.length > 0 ? (
              <SectionCard title={t('cashier:searchResultsPatients')}>
                <DataTable
                  columns={patientHitColumns}
                  rows={searchData.patients.map((p) => ({
                    ...p,
                    id: p.patient.id,
                  }))}
                  onRowOpen={(row) => void openPatientBill(row.patient.id)}
                />
              </SectionCard>
            ) : null}
            {!searchData.loading &&
            searchData.receipts.length === 0 &&
            searchData.patients.length === 0 ? (
              <EmptyState
                title={t('cashier:noSearchMatches', { query: query.trim() })}
                body={t('cashier:emptyBody')}
              />
            ) : null}
          </div>
        ) : todayLoading ? (
          <LoadingRows rows={6} />
        ) : openBill ? (
          <div className="flex flex-col gap-5">
            {unfinishedNotices}

            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <BodyText weight="bold">
                  {openBill.visit.is_walk_in
                    ? openBill.visit.buyer_name || t('cashier:status.walk_in')
                    : openBill.patient?.is_unknown_patient
                      ? t('cashier:unknownPatient')
                      : openBill.patient?.full_name ||
                        openBill.visit.visit_number}
                </BodyText>
                <HelpText>
                  {[
                    openBill.patient?.patient_number,
                    openBill.visit.visit_number,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </HelpText>
              </div>
              {openBillStatus ? (
                <Status
                  tone={openBillStatus.tone}
                  label={t(`cashier:status.${openBillStatus.key}`)}
                />
              ) : null}
            </div>

            <DataTable
              compact
              columns={[
                {
                  key: 'item',
                  header: t('cashier:columns.item'),
                  render: (row) => (
                    <BodyText weight="semibold">{row.name}</BodyText>
                  ),
                },
                {
                  key: 'qty',
                  header: t('cashier:columns.qty'),
                  align: 'right',
                  render: (row) => (
                    <BodyText numeric>
                      {row.quantity} {row.unit_name}
                    </BodyText>
                  ),
                },
                {
                  key: 'amount',
                  header: t('cashier:columns.amount'),
                  align: 'right',
                  render: (row) =>
                    row.amount !== null ? (
                      <Money
                        amount={row.amount}
                        currency={currency}
                        locale={lang}
                      />
                    ) : (
                      <Status
                        tone="warn"
                        label={t('cashier:status.price_needed')}
                      />
                    ),
                },
              ]}
              rows={openBill.billItems.filter((i) => !i.cancelled_at)}
            />

            <Separator />
            <div className="flex flex-wrap items-end gap-8">
              <div className="flex flex-col gap-1">
                <HelpText>{t('cashier:queue.stillToPay')}</HelpText>
                <Money
                  amount={Math.max(0, openBill.totals.balance)}
                  currency={currency}
                  locale={lang}
                  showCurrency
                  size="balance"
                />
              </div>

              {openBill.totals.balance > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <HelpText>{t('cashier:queue.paidWith')}</HelpText>
                  <Choice
                    ariaLabel={t('cashier:queue.paidWith')}
                    value={preferredMethod}
                    onChange={setPreferredMethod}
                    options={paymentMethods.map((m) => ({
                      value: m,
                      label: paymentMethodLabel(t, m),
                    }))}
                  />
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {unfinishedNotices}
            <EmptyState
              title={t('cashier:emptyTitle')}
              body={t('cashier:emptyBody')}
              action={
                <Button type="button" variant="main" onClick={goNewBill}>
                  {t('cashier:newBill')}
                </Button>
              }
            />
          </div>
        )}
      </QueuePage>

      <Dialog
        open={scannedWalkIn !== null}
        onOpenChange={(open) => {
          if (!open) setScannedWalkIn(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('cashier:scan.startWalkInTitle', {
                name: scannedWalkIn?.displayLabel ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('cashier:scan.startWalkInBody')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setScannedWalkIn(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={submitting}
              onClick={handleConfirmWalkInScan}
            >
              {t('cashier:scan.startWalkInConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintPortal
        triggerKey={printBlankKey}
        onAfterPrint={() => setPrintBlankKey(null)}
      >
        <BlankPaperForm
          hospitalName={clinic?.name ?? ''}
          address={clinic?.address}
          phone={clinic?.phone}
          isTestData={Boolean(clinic?.is_sample)}
        />
      </PrintPortal>
    </>
  )
}
