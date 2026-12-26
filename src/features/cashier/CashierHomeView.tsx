import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { Button } from '@/components/ui/button'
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
import { formatDate } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { isUnpaidWalkIn } from '@/rules/cashier'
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

  const goNewBill = useCallback(() => {
    navigate(`${hospitalPath(normalizedCode, 'patients/new')}?mode=bill`)
  }, [navigate, normalizedCode])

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault()
        goNewBill()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goNewBill])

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
  }, [normalizedCode, clinicId, t])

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

  const searchBoxResults = useMemo<SearchBoxResult[]>(() => {
    const out: SearchBoxResult[] = []
    for (const r of searchData.receipts.slice(0, 4)) {
      const name = r.visit.is_walk_in
        ? r.visit.buyer_name || t('cashier:status.walk_in')
        : r.patient?.full_name || r.visit.visit_number
      if (r.payment) {
        out.push({
          id: `rec:${r.visit.id}:${r.payment.id}`,
          name: `${r.payment.receipt_number} — ${name}`,
          meta: `${paymentMethodLabel(t, r.payment.method)} · ${formatDate(r.payment.taken_at, lang, timeZone)}`,
          trailing: formatMoney(r.payment.amount, currency, lang),
        })
      } else {
        out.push({
          id: `rec:${r.visit.id}:${r.visit.id}`,
          name: `${r.visit.visit_number} — ${name}`,
          meta: formatDate(r.visit.opened_at, lang, timeZone),
          trailing: r.totals
            ? formatMoney(r.totals.total, currency, lang)
            : undefined,
        })
      }
    }
    for (const hit of searchData.patients.slice(0, 4)) {
      out.push({
        id: `pt:${hit.patient.id}`,
        name: hit.patient.full_name,
        meta: [hit.patient.patient_number, hit.patient.phone]
          .filter(Boolean)
          .join(' · '),
        trailing:
          hit.balance > 0
            ? formatMoney(hit.balance, currency, lang)
            : undefined,
      })
    }
    return out
  }, [searchData, t, lang, timeZone, currency])

  const handleSearchSelect = (item: SearchBoxResult) => {
    if (item.id.startsWith('rec:')) {
      const visitId = item.id.split(':')[1]
      navigate(hospitalPath(normalizedCode, `cashier/bill/${visitId}`))
    } else if (item.id.startsWith('pt:')) {
      const patientId = item.id.slice(3)
      void openPatientBill(patientId)
    }
  }

  const todayColumns = useMemo<
    readonly DataTableColumn<CashierTodayBillRow & { id: string }>[]
  >(
    () => [
      {
        key: 'patient',
        header: t('cashier:columns.patient'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            {row.visit.is_walk_in ? (
              <>
                {row.visit.buyer_name ? (
                  <span>{row.visit.buyer_name}</span>
                ) : null}
                <Status tone="info" label={t('cashier:status.walk_in')} />
              </>
            ) : (
              <>
                <span>{row.patient?.full_name ?? row.visit.visit_number}</span>
                {row.visit.is_emergency ? (
                  <Status tone="bad" label={t('cashier:status.emergency')} />
                ) : null}
              </>
            )}
          </div>
        ),
      },
      {
        key: 'number',
        header: t('cashier:columns.number'),
        render: (row) =>
          row.visit.is_walk_in && row.receipt_number
            ? row.receipt_number
            : (row.patient?.patient_number ?? row.visit.visit_number),
      },
      {
        key: 'total',
        header: t('cashier:columns.total'),
        align: 'right',
        render: (row) => (
          <Money amount={row.totals.total} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'paid',
        header: t('cashier:columns.paid'),
        align: 'right',
        render: (row) => (
          <Money amount={row.totals.paid} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'balance',
        header: t('cashier:columns.balance'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.totals.balance}
            currency={currency}
            locale={lang}
          />
        ),
      },
      {
        key: 'status',
        header: t('cashier:columns.status'),
        render: (row) => {
          const isEmptyBill =
            row.totals.total === 0 &&
            row.totals.paid === 0 &&
            row.totals.missing_prices === 0
          return (
            <div className="flex flex-wrap items-center gap-1">
              {isEmptyBill ? (
                <Status tone="info" label={t('cashier:status.no_items')} />
              ) : isUnpaidWalkIn(row.visit, row.totals.paid) ? (
                <Status
                  tone="warn"
                  label={t('cashier:status.waitingForPayment')}
                />
              ) : (
                <Status
                  tone={billStatusTone(row.totals.status)}
                  label={t(`cashier:status.${row.totals.status}`)}
                />
              )}
              {row.totals.missing_prices > 0 ? (
                <Status tone="warn" label={t('cashier:status.price_needed')} />
              ) : null}
              {row.has_waiting_payment_request ? (
                <Status
                  tone="info"
                  label={t('cashier:bill.mobileMoney.waitingBadge')}
                />
              ) : null}
              {row.has_rejected ? (
                <Status tone="bad" label={t('cashier:status.not_saved')} />
              ) : row.has_pending ? (
                <Status tone="warn" label={t('cashier:status.waiting')} />
              ) : null}
            </div>
          )
        },
      },
    ],
    [t, currency, lang],
  )

  const patientHitColumns = useMemo<
    readonly DataTableColumn<CashierSearchPatientHit & { id: string }>[]
  >(
    () => [
      {
        key: 'patient',
        header: t('cashier:columns.patient'),
        render: (row) => row.patient.full_name,
      },
      {
        key: 'number',
        header: t('cashier:columns.number'),
        render: (row) => row.patient.patient_number,
      },
      {
        key: 'balance',
        header: t('cashier:columns.balance'),
        align: 'right',
        render: (row) => (
          <Money amount={row.balance} currency={currency} locale={lang} />
        ),
      },
    ],
    [t, currency, lang],
  )

  const receiptHitColumns = useMemo<
    readonly DataTableColumn<CashierSearchReceiptHit & { id: string }>[]
  >(
    () => [
      {
        key: 'receipt',
        header: t('cashier:columns.receipt'),
        render: (row) =>
          row.payment ? row.payment.receipt_number : row.visit.visit_number,
      },
      {
        key: 'patient',
        header: t('cashier:columns.patient'),
        render: (row) =>
          row.visit.is_walk_in
            ? row.visit.buyer_name || t('cashier:status.walk_in')
            : (row.patient?.full_name ?? row.visit.visit_number),
      },
      {
        key: 'date',
        header: t('cashier:columns.date'),
        render: (row) =>
          formatDate(
            row.payment ? row.payment.taken_at : row.visit.opened_at,
            lang,
            timeZone,
          ),
      },
      {
        key: 'method',
        header: t('cashier:columns.method'),
        render: (row) =>
          row.payment ? paymentMethodLabel(t, row.payment.method) : '—',
      },
      {
        key: 'amount',
        header: t('cashier:columns.amount'),
        align: 'right',
        render: (row) => (
          <Money
            amount={row.payment ? row.payment.amount : (row.totals?.total ?? 0)}
            currency={currency}
            locale={lang}
          />
        ),
      },
    ],
    [t, currency, lang, timeZone],
  )

  const notices =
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
    ) : undefined

  return (
    <>
      <ListPage
        title={t('cashier:title')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="other"
              onClick={() => setPrintBlankKey(Date.now())}
            >
              {t('cashier:printBlankForms')}
            </Button>
            <Button
              type="button"
              variant="main"
              shortcut="F2"
              onClick={goNewBill}
            >
              {t('cashier:newBill')}
            </Button>
          </div>
        }
        notice={notices}
        controls={
          <SearchBox
            label={t('cashier:title')}
            placeholder={t('cashier:searchPlaceholder')}
            value={query}
            onChange={setQuery}
            results={/^V-?\d/i.test(query.trim()) ? [] : searchBoxResults}
            onSelect={handleSearchSelect}
            emptyText={
              /^V-?\d/i.test(query.trim()) ||
              searchData.receipts.length > 0 ||
              searchData.patients.length > 0
                ? ''
                : t('cashier:noSearchMatches', { query })
            }
            autoFocus
            clearOnSelect={false}
          />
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
        ) : (
          <DataTable
            columns={todayColumns}
            rows={todayRows.map((r) => ({ ...r, id: r.visit_id }))}
            onRowOpen={(row) =>
              navigate(
                hospitalPath(normalizedCode, `cashier/bill/${row.visit_id}`),
              )
            }
            empty={
              <EmptyState
                title={t('cashier:emptyTitle')}
                body={t('cashier:emptyBody')}
                action={
                  <Button type="button" variant="main" onClick={goNewBill}>
                    {t('cashier:newBill')}
                  </Button>
                }
              />
            }
          />
        )}
      </ListPage>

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
