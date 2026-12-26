import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { isPopupOpen } from '@/components/shared/Popup'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import { SharedIcon, WsEmptyState } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import {
  billDraftScreen,
  useUnfinishedBillDrafts,
  type PendingVisitMeta,
  type UnfinishedBillDraftInfo,
} from '@/db/billDrafts'
import {
  findLatestOpenVisitForPatient,
  findProductOptionByBarcode,
  useCashierSearch,
  useCashierTodayBills,
  type CatalogBillItemOption,
} from '@/db/cashier'
import { clearPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  BillingQueuePanel,
  type QueueSort,
  type QueueTab,
} from '@/features/cashier/BillingQueuePanel'
import {
  CashierBill,
  type CashierBillHandle,
} from '@/features/cashier/CashierBill'
import { useActiveStaff } from '@/features/cashier/useActiveStaff'
import { usePanelLayout } from '@/features/cashier/usePanelLayout'
import { useAppHeader } from '@/lib/appHeaderContext'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { addToBillDraft } from '@/rules/billDraft'
import { roleAllowsAction } from '@/rules/permissions'

const NewBillPopup = lazy(() =>
  import('@/features/cashier/NewBillPopup').then((m) => ({
    default: m.NewBillPopup,
  })),
)
const EmergencyBillPopup = lazy(() =>
  import('@/features/cashier/EmergencyBillPopup').then((m) => ({
    default: m.EmergencyBillPopup,
  })),
)
const UnfinishedBillPopup = lazy(() =>
  import('@/features/cashier/UnfinishedBillPopup').then((m) => ({
    default: m.UnfinishedBillPopup,
  })),
)
const StartWalkInScanPopup = lazy(() =>
  import('@/features/cashier/StartWalkInScanPopup').then((m) => ({
    default: m.StartWalkInScanPopup,
  })),
)

interface CashierLocationState {
  /** A bill that is not saved yet. */
  pendingVisit?: PendingVisitMeta
  /** New bill opens with this patient already chosen. */
  newBillPatientId?: string
  /** The cursor goes to Cash received. */
  openPayment?: boolean
  depositMode?: boolean
  returnToAdmitted?: string
}

type PagePopup =
  | { kind: 'new'; draftVisitId?: string; patientId?: string }
  | { kind: 'emergency' }
  | { kind: 'unfinished'; draft: UnfinishedBillDraftInfo }
  | { kind: 'scan'; option: CatalogBillItemOption }

export interface CashierWorkspaceProps {
  /** Pop-up that belongs to the address, over the queue or the bill. */
  initialPopup?: 'new' | 'emergency' | 'admit' | 'discharge' | null
}

export function CashierWorkspace({
  initialPopup = null,
}: CashierWorkspaceProps) {
  const { code = '', visitId: routeVisitId = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['cashier', 'common'])
  const navigate = useNavigate()
  const location = useLocation()
  const locState = (location.state ?? {}) as CashierLocationState
  const { setHeader } = useAppHeader()
  const clinic = useHospitalRecord(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const staff = useActiveStaff(hospitalCode)
  const { staffId, roles, deviceId } = staff
  const readOnly =
    roles.length > 0 &&
    !roleAllowsAction(roles, 'bill.add_items') &&
    !roleAllowsAction(roles, 'payment.record')

  const [tab, setTab] = useState<QueueTab>('to_pay')
  const [sort, setSort] = useState<QueueSort>('newest')
  const [query, setQuery] = useState('')
  const { rows: todayRows, loading } = useCashierTodayBills(
    hospitalCode,
    clinicId,
    timeZone,
  )
  const toPayRows = useMemo(
    () =>
      todayRows.filter(
        (r) =>
          r.totals.balance > 0 ||
          r.totals.missing_prices > 0 ||
          r.has_waiting_payment_request,
      ),
    [todayRows],
  )
  const search = useCashierSearch(hospitalCode, clinicId, query, timeZone)

  const layout = usePanelLayout()
  const [phoneStep, setPhoneStep] = useState<'bill' | 'pay'>('bill')

  // Without a bill in the address the first one shows, and stays when others
  // arrive above it.
  const [firstId, setFirstId] = useState('')
  const firstStillThere = todayRows.some((r) => r.visit_id === firstId)
  const firstNow = firstStillThere ? firstId : (toPayRows[0]?.visit_id ?? '')
  if (firstNow !== firstId) setFirstId(firstNow)
  const selectedId = routeVisitId || (layout === 'phone' ? '' : firstNow)

  const drafts = useUnfinishedBillDrafts(hospitalCode, staffId)
  // Typed rows on the bill that is open are seen there, not in the queue.
  const otherDrafts = drafts.filter(
    (d) =>
      d.visitId !== selectedId ||
      (d.isWalkIn && !todayRows.some((r) => r.visit_id === d.visitId)),
  )

  const billRef = useRef<CashierBillHandle>(null)
  const { runLocked } = useSubmitLock()
  const [popup, setPopup] = useState<PagePopup | null>(null)
  const [cashFocus, setCashFocus] = useState(0)
  const [blankKey, setBlankKey] = useState<number | null>(null)

  // The addresses cashier/new and cashier/emergency open their pop-up.
  const [seenAddress, setSeenAddress] = useState('')
  if (seenAddress !== location.key) {
    setSeenAddress(location.key)
    if (initialPopup === 'new') {
      setPopup({ kind: 'new', patientId: locState.newBillPatientId })
    } else if (initialPopup === 'emergency') {
      setPopup({ kind: 'emergency' })
    }
    if (locState.openPayment) {
      setPhoneStep('pay')
      setCashFocus((n) => n + 1)
    }
  }

  const goTo = useCallback(
    (path: string, state?: CashierLocationState, replace = false) =>
      void navigate(hospitalPath(hospitalCode, path), { state, replace }),
    [navigate, hospitalCode],
  )
  const closePopup = () => {
    setPopup(null)
    if (initialPopup === 'new' || initialPopup === 'emergency') {
      goTo('cashier', undefined, true)
    }
  }
  /** Typed rows are saved before another bill takes their place. */
  const openBill = (visitId: string) => {
    void runLocked(async () => {
      if (visitId === selectedId) billRef.current?.showPayment()
      else await billRef.current?.saveTyped()
      setPhoneStep('bill')
      goTo(`cashier/bill/${visitId}`)
    })
  }
  const backToQueue = () => {
    void runLocked(async () => {
      await billRef.current?.saveTyped()
      setFirstId('')
      setPhoneStep('bill')
      goTo('cashier')
    })
  }

  const newBill = () => {
    void runLocked(async () => {
      await billRef.current?.saveTyped()
      const draft = otherDrafts[0]
      setPopup(draft ? { kind: 'unfinished', draft } : { kind: 'new' })
    })
  }
  const choosePatient = (patientId: string) => {
    void findLatestOpenVisitForPatient(hospitalCode, patientId, timeZone).then(
      (open) =>
        open ? openBill(open.id) : setPopup({ kind: 'new', patientId }),
    )
  }
  const focusCash = () => {
    setPhoneStep('pay')
    setCashFocus((n) => n + 1)
  }

  const newBillRef = useRef(newBill)
  useEffect(() => {
    newBillRef.current = newBill
  })

  useEffect(() => {
    setHeader({
      title: t('cashier:title'),
      flush: true,
      actions: readOnly ? undefined : (
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => setBlankKey(Date.now())}
          >
            <SharedIcon name="printer" />
            <span>{t('cashier:printBlankForms')}</span>
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() => setPopup({ kind: 'emergency' })}
          >
            {t('cashier:ws.emergency')}
          </Button>
          <Button
            type="button"
            variant="main"
            shortcut="F2"
            onClick={() => newBillRef.current()}
          >
            {t('cashier:newBill')}
          </Button>
        </>
      ),
    })
  }, [setHeader, t, readOnly])

  useEffect(() => {
    if (readOnly) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isPopupOpen()) return
      if (e.key === 'F2') {
        e.preventDefault()
        newBillRef.current()
      } else if (e.key === 'F4' && selectedId) {
        e.preventDefault()
        focusCash()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readOnly, selectedId])

  // In the search of a bill a scan adds to it, elsewhere it starts a sale.
  useEffect(() => {
    if (!clinicId || readOnly) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok || isPopupOpen()) return
        void findProductOptionByBarcode(
          hospitalCode,
          clinicId,
          event.code,
        ).then((option) => {
          if (!option) {
            appFeedback.showScan({
              kind: 'bad',
              title: t('cashier:scan.unknownBarcode', { code: event.code }),
            })
          } else if (billRef.current?.addScanned(option)) {
            appFeedback.showScan({
              kind: 'ok',
              title: t('cashier:scan.addedProduct', {
                name: option.displayLabel,
              }),
            })
          } else {
            setPopup({ kind: 'scan', option })
          }
        })
      },
    })
  }, [clinicId, readOnly, hospitalCode, t])

  const startWalkIn = async (option: CatalogBillItemOption) => {
    const visitId = crypto.randomUUID()
    await savePersonDraft(hospitalCode, staffId, billDraftScreen(visitId), {
      items: addToBillDraft([], option, crypto.randomUUID()),
      buyerName: '',
      pendingVisit: {
        patient_id: null,
        is_walk_in: true,
        buyer_name: null,
        is_emergency: false,
      } satisfies PendingVisitMeta,
    })
    setPopup({ kind: 'new', draftVisitId: visitId })
  }

  const nextRow = toPayRows.find((r) => r.visit_id !== selectedId)
  const nextBill = nextRow
    ? {
        visitId: nextRow.visit_id,
        name: nextRow.visit.is_walk_in
          ? nextRow.visit.buyer_name || t('cashier:status.walk_in')
          : nextRow.patient?.is_unknown_patient
            ? t('cashier:newPatient.unknownPatient')
            : nextRow.patient?.full_name || nextRow.visit.visit_number,
      }
    : null

  if (!clinic) return <Workspace>{null}</Workspace>

  if (readOnly) {
    return (
      <Workspace>
        <CashierBill
          key={selectedId}
          readOnly
          hospitalCode={hospitalCode}
          clinic={clinic}
          visitId={selectedId}
          staff={staff}
          billBack={{
            label: t('cashier:ws.backToReport'),
            onClick: () => void navigate(-1),
          }}
          onOpenBill={openBill}
          onBackToQueue={() => void navigate(-1)}
        />
      </Workspace>
    )
  }

  const queueHidden = layout !== 'desktop' && Boolean(selectedId)
  const phone = layout === 'phone'

  return (
    <>
      <Workspace ariaLabel={t('cashier:title')}>
        <BillingQueuePanel
          currency={currency}
          timeZone={timeZone}
          toPayRows={toPayRows}
          recentRows={todayRows}
          unfinishedDrafts={otherDrafts}
          selectedVisitId={selectedId}
          activeTab={tab}
          onTabChange={setTab}
          sort={sort}
          onSortChange={setSort}
          query={query}
          onQueryChange={setQuery}
          searchPatients={search.patients}
          searchBills={search.bills}
          searchReceipts={search.receipts}
          searchLoading={search.loading}
          loading={loading}
          onSelectBill={openBill}
          onSelectDraft={(draftVisitId) =>
            setPopup({ kind: 'new', draftVisitId })
          }
          onSelectPatient={choosePatient}
          className={queueHidden ? 'hidden' : undefined}
        />

        {selectedId ? (
          <CashierBill
            key={selectedId}
            ref={billRef}
            hospitalCode={hospitalCode}
            clinic={clinic}
            visitId={selectedId}
            staff={staff}
            pendingFromPage={locState.pendingVisit}
            depositMode={locState.depositMode}
            addressPopup={
              initialPopup === 'admit' || initialPopup === 'discharge'
                ? initialPopup
                : null
            }
            cashFocus={cashFocus}
            nextBill={nextBill}
            billBack={
              phone
                ? { label: t('cashier:ws.backToQueue'), onClick: backToQueue }
                : undefined
            }
            payBack={
              phone
                ? {
                    label: t('cashier:ws.billDetails'),
                    onClick: () => setPhoneStep('bill'),
                  }
                : layout === 'tablet'
                  ? { label: t('cashier:ws.backToQueue'), onClick: backToQueue }
                  : undefined
            }
            billClassName={phone && phoneStep === 'pay' ? 'hidden' : undefined}
            payClassName={phone && phoneStep !== 'pay' ? 'hidden' : undefined}
            onOpenBill={openBill}
            onBackToQueue={backToQueue}
            onNewBill={newBill}
            onGoToPayment={phone ? () => setPhoneStep('pay') : undefined}
            onReturnToAdmitted={
              locState.returnToAdmitted
                ? () => goTo(`admitted/${locState.returnToAdmitted}`)
                : undefined
            }
          />
        ) : (
          <WorkspacePanel
            slot="ws-bill"
            ariaLabel={t('cashier:ws.billDetails')}
            className={phone ? 'hidden' : undefined}
          >
            {loading ? null : (
              <WsEmptyState
                icon="receipt"
                title={t('cashier:queue.selectPrompt')}
              />
            )}
          </WorkspacePanel>
        )}
      </Workspace>

      <Suspense fallback={null}>
        {popup?.kind === 'scan' ? (
          <StartWalkInScanPopup
            option={popup.option}
            currency={currency}
            onClose={() => setPopup(null)}
            onConfirm={() => void runLocked(() => startWalkIn(popup.option))}
          />
        ) : null}

        {popup?.kind === 'new' ? (
          <NewBillPopup
            key={popup.draftVisitId ?? popup.patientId ?? 'new'}
            hospitalCode={hospitalCode}
            clinicId={clinicId}
            currency={currency}
            timeZone={timeZone}
            staffId={staffId}
            deviceId={deviceId}
            draftVisitId={popup.draftVisitId}
            initialPatientId={popup.patientId}
            onClose={closePopup}
            onDone={(visitId, { takePayment, pendingVisit }) => {
              if (!takePayment) {
                closePopup()
                return
              }
              setPopup(null)
              goTo(`cashier/bill/${visitId}`, {
                pendingVisit: pendingVisit ?? undefined,
                openPayment: true,
              })
            }}
          />
        ) : null}

        {popup?.kind === 'emergency' ? (
          <EmergencyBillPopup
            hospitalCode={hospitalCode}
            clinicId={clinicId}
            currency={currency}
            timeZone={timeZone}
            staffId={staffId}
            deviceId={deviceId}
            onClose={closePopup}
            onSaved={(visitId) => {
              setPopup(null)
              setPhoneStep('bill')
              goTo(`cashier/bill/${visitId}`)
            }}
          />
        ) : null}

        {popup?.kind === 'unfinished' ? (
          <UnfinishedBillPopup
            draft={popup.draft}
            currency={currency}
            onClose={() => setPopup(null)}
            onContinue={() =>
              setPopup({ kind: 'new', draftVisitId: popup.draft.visitId })
            }
            onStartAnother={() => setPopup({ kind: 'new' })}
            onDiscard={() => {
              void clearPersonDraft(
                hospitalCode,
                staffId,
                billDraftScreen(popup.draft.visitId),
              )
              setPopup({ kind: 'new' })
            }}
          />
        ) : null}
      </Suspense>

      <PrintPortal triggerKey={blankKey} onAfterPrint={() => setBlankKey(null)}>
        <BlankPaperForm
          hospitalName={clinic.name}
          address={clinic.address}
          phone={clinic.phone}
          isTestData={clinic.is_sample}
        />
      </PrintPortal>
    </>
  )
}
