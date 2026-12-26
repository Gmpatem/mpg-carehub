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
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { BlankPaperForm } from '@/components/shared/paper/BlankPaperForm'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import {
  ReceiptPaper,
  type PaperBillLine,
} from '@/components/shared/paper/ReceiptPaper'
import { Workspace } from '@/components/shared/Workspace'
import { SharedIcon } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalDayTick, useVisitBedStays } from '@/db/admission'
import {
  findLatestOpenVisitForPatient,
  findProductOptionByBarcode,
  readBillSnapshotForPrint,
  useBillDetail,
  useCashierSearch,
  useCashierTodayBills,
  useCatalogSearchForBill,
  useEarlierVisitsForPatient,
  usePendingBillPatientInfo,
  useUnfinishedBillDrafts,
  useVisitPaymentRequests,
  type CatalogBillItemOption,
  type PrintBillSnapshot,
} from '@/db/cashier'
import { getHospitalDb, subscribeDraftsChanges } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import type { BillItemRecord, PaymentRecord } from '@/db/types'
import { BillDetailsPanel } from '@/features/cashier/BillDetailsPanel'
import {
  BillingQueuePanel,
  type QueueSort,
  type QueueTab,
} from '@/features/cashier/BillingQueuePanel'
import { CancelItemPopup } from '@/features/cashier/CancelItemPopup'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import type {
  BillTableRow,
  DraftBillItem,
  PendingVisitMeta,
} from '@/features/cashier/cashierWorkspaceTypes'
import { CorrectPaymentDialog } from '@/features/cashier/CorrectPaymentDialog'
import { InsufficientStockPopup } from '@/features/cashier/InsufficientStockPopup'
import { PaymentEarlierPopup } from '@/features/cashier/PaymentEarlierPopup'
import {
  ReceivePaymentPanel,
  type ReceivePaymentSavedState,
} from '@/features/cashier/ReceivePaymentPanel'
import { RefundPaymentDialog } from '@/features/cashier/RefundPaymentDialog'
import { SetMissingPricePopup } from '@/features/cashier/SetMissingPricePopup'
import { StartWalkInScanPopup } from '@/features/cashier/StartWalkInScanPopup'
import { WhoIsPatientDialog } from '@/features/cashier/WhoIsPatientDialog'

const LazyAdmitPatientPopup = lazy(() =>
  import('@/features/cashier/AdmitPatientPopup').then((m) => ({
    default: m.AdmitPatientPopup,
  })),
)
const LazyDischargePatientPopup = lazy(() =>
  import('@/features/cashier/DischargePatientPopup').then((m) => ({
    default: m.DischargePatientPopup,
  })),
)
const LazyChangeBedDialog = lazy(() =>
  import('@/features/cashier/ChangeBedDialog').then((m) => ({
    default: m.ChangeBedDialog,
  })),
)
const LazyUndoDischargePopup = lazy(() =>
  import('@/features/cashier/UndoDischargePopup').then((m) => ({
    default: m.UndoDischargePopup,
  })),
)
const LazyNewBillPopup = lazy(() =>
  import('@/features/cashier/NewBillPopup').then((m) => ({
    default: m.NewBillPopup,
  })),
)
const LazyEmergencyBillPopup = lazy(() =>
  import('@/features/cashier/EmergencyBillPopup').then((m) => ({
    default: m.EmergencyBillPopup,
  })),
)
const LazyUnfinishedBillPopup = lazy(() =>
  import('@/features/cashier/UnfinishedBillPopup').then((m) => ({
    default: m.UnfinishedBillPopup,
  })),
)
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatDate, formatDateTime } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import {
  computePaymentRefundEligibility,
  isUnpaidWalkIn,
} from '@/rules/cashier'
import { roleAllowsAction } from '@/rules/permissions'
import { computeLeftToDispense } from '@/rules/stock'
import { changeBedOp, undoDischargeOp } from '@/sync/admissionApply'
import {
  addBillItemsOp,
  cancelBillItemOp,
  correctPaymentOp,
  moveVisitOp,
  openVisitOp,
  refundPaymentOp,
  saveDraftAndRecordPaymentOp,
  setBillItemPriceOp,
} from '@/sync/cashierOps'
import { enqueueAndApplyOp } from '@/sync/localApply'
import {
  checkMobileMoneyRequest,
  startMobileMoneyRequest,
  waitForVisitOpsSynced,
} from '@/sync/mobileMoney'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordBillTakeOffReturnOp } from '@/sync/stockApply'

interface CashierOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

type PrintJobState =
  | {
      kind: 'payment'
      payment: PaymentRecord
      snapshot: PrintBillSnapshot
      isCopy: boolean
      key: number
    }
  | { kind: 'bill'; snapshot: PrintBillSnapshot; key: number }

export interface CashierWorkspaceProps {
  /** Pop-up that belongs to the address, over the queue or the bill. */
  initialPopup?: 'new' | 'emergency' | 'admit' | 'discharge' | null
}

export function CashierWorkspace({
  initialPopup = null,
}: CashierWorkspaceProps) {
  const { code = '', visitId: routeVisitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const { setHeader } = useAppHeader()
  const outletCtx = useOutletContext<CashierOutletContext | undefined>()

  const locState = (location.state ?? {}) as {
    pendingVisit?: PendingVisitMeta
    openTakePayment?: boolean
    depositMode?: boolean
    returnToAdmitted?: string
  }

  const clinic = useHospitalRecord(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const clinicMethods = useMemo(
    () => clinic?.payment_methods ?? ['cash', 'mtn_momo', 'orange_money'],
    [clinic?.payment_methods],
  )

  const [fallbackStaff, setFallbackStaff] = useState<{
    id: string
    name: string
    username: string
    roles: string[]
  } | null>(null)
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackStaff({
            id: staff.staff_id,
            name: staff.full_name,
            username: staff.username,
            roles: staff.roles,
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  const staffId = outletCtx?.activeStaffId || fallbackStaff?.id || ''
  const staffName = outletCtx?.activeStaffName || fallbackStaff?.name || ''
  const staffUsername =
    outletCtx?.activeStaffUsername || fallbackStaff?.username || ''
  const staffRoles = outletCtx?.activeStaffRoles ?? fallbackStaff?.roles ?? []

  const isReadOnlyViewer =
    staffRoles.length > 0 &&
    !roleAllowsAction(staffRoles, 'bill.add_items') &&
    !roleAllowsAction(staffRoles, 'payment.record')
  const canSetPrice = roleAllowsAction(staffRoles, 'bill.set_price')
  const canEditBill =
    !isReadOnlyViewer &&
    (staffRoles.length === 0 || roleAllowsAction(staffRoles, 'bill.add_items'))
  const canAdmit =
    !isReadOnlyViewer &&
    (staffRoles.length === 0 || roleAllowsAction(staffRoles, 'visit.admit'))
  const canTakePayment =
    !isReadOnlyViewer &&
    (staffRoles.length === 0 || roleAllowsAction(staffRoles, 'payment.record'))
  const canCancelItem =
    !isReadOnlyViewer &&
    (staffRoles.length === 0 ||
      roleAllowsAction(staffRoles, 'bill.cancel_item'))
  const canTakeOffReturn =
    !isReadOnlyViewer &&
    (staffRoles.length === 0 ||
      roleAllowsAction(staffRoles, 'bill.take_off_return'))
  const canDispense = roleAllowsAction(staffRoles, 'dispense.record')

  const [activeTab, setActiveTab] = useState<QueueTab>('to_pay')
  const [sort, setSort] = useState<QueueSort>('newest')
  const [queueQuery, setQueueQuery] = useState('')
  const [viewportMode, setViewportMode] = useState<
    'phone' | 'tablet' | 'desktop'
  >(() => {
    if (typeof window === 'undefined') return 'desktop'
    if (window.innerWidth < 900) return 'phone'
    if (window.innerWidth < 1100) return 'tablet'
    return 'desktop'
  })
  const [phoneStep, setPhoneStep] = useState<'queue' | 'bill' | 'pay'>('bill')
  const isPhoneWidth = viewportMode === 'phone'
  const isTabletSplit = viewportMode === 'tablet'
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 900) setViewportMode('phone')
      else if (window.innerWidth < 1100) setViewportMode('tablet')
      else setViewportMode('desktop')
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const { rows: todayRows, loading: todayLoading } = useCashierTodayBills(
    normalizedCode,
    clinicId,
    timeZone,
  )
  const unfinishedDrafts = useUnfinishedBillDrafts(normalizedCode, staffId)
  const searchData = useCashierSearch(
    normalizedCode,
    clinicId,
    queueQuery,
    timeZone,
  )

  const { toPayRows, recentRows } = useMemo(() => {
    const toPay = todayRows.filter(
      (r) =>
        r.totals.balance > 0 ||
        r.totals.missing_prices > 0 ||
        r.has_waiting_payment_request,
    )
    return { toPayRows: toPay, recentRows: todayRows }
  }, [todayRows])

  const selectedVisitId = useMemo(() => {
    if (routeVisitId) return routeVisitId
    if (isPhoneWidth) return ''
    if (activeTab === 'to_pay') return toPayRows[0]?.visit_id ?? ''
    return recentRows[0]?.visit_id ?? ''
  }, [routeVisitId, isPhoneWidth, activeTab, toPayRows, recentRows])

  const draftScreen = selectedVisitId ? `bill:${selectedVisitId}` : ''
  const [draftItems, setDraftItems] = useState<DraftBillItem[]>([])
  const [buyerName, setBuyerName] = useState('')
  const [pendingVisit, setPendingVisit] = useState<PendingVisitMeta | null>(
    () => locState.pendingVisit ?? null,
  )
  const draftLoadedRef = useRef('')
  const draftGenRef = useRef(0)
  const draftWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const localDraftWriteInFlightRef = useRef(0)

  const [itemSearchQuery, setItemSearchQuery] = useState('')
  const [savedState, setSavedState] = useState<ReceivePaymentSavedState | null>(
    null,
  )
  const [stoppedWaitingIds, setStoppedWaitingIds] = useState<string[]>([])
  const [checkingReq, setCheckingReq] = useState(false)
  const [printBlankKey, setPrintBlankKey] = useState<number | null>(null)
  const [printJob, setPrintJob] = useState<PrintJobState | null>(null)
  const [scannedWalkIn, setScannedWalkIn] =
    useState<CatalogBillItemOption | null>(null)
  const [outOfStockOption, setOutOfStockOption] =
    useState<CatalogBillItemOption | null>(null)
  const [cancelTarget, setCancelTarget] = useState<BillTableRow | null>(null)
  const [setPriceTarget, setSetPriceTarget] = useState<BillTableRow | null>(
    null,
  )
  const [refundTarget, setRefundTarget] = useState<PaymentRecord | null>(null)
  const [correctTarget, setCorrectTarget] = useState<PaymentRecord | null>(null)
  const [whoIsOpen, setWhoIsOpen] = useState(false)
  const [paymentEarlierOpen, setPaymentEarlierOpen] = useState(false)
  const [changeBedOpen, setChangeBedOpen] = useState(false)
  const [undoDischargeOpen, setUndoDischargeOpen] = useState(false)
  const [newBillOpen, setNewBillOpen] = useState(initialPopup === 'new')
  const [emergencyOpen, setEmergencyOpen] = useState(
    initialPopup === 'emergency',
  )
  const [unfinishedPromptOpen, setUnfinishedPromptOpen] = useState(false)

  const cashInputRef = useRef<HTMLInputElement>(null)
  const addItemInputRef = useRef<HTMLInputElement>(null)
  const { submitting, runLocked } = useSubmitLock()

  // Reset saved confirmation when changing bills.
  const prevSelectedVisitRef = useRef(selectedVisitId)
  useEffect(() => {
    if (prevSelectedVisitRef.current !== selectedVisitId) {
      prevSelectedVisitRef.current = selectedVisitId
      setSavedState(null)
      setItemSearchQuery('')
    }
  }, [selectedVisitId])

  useEffect(() => {
    if (initialPopup === 'new') setNewBillOpen(true)
    else if (initialPopup === 'emergency') setEmergencyOpen(true)
  }, [initialPopup])

  const goNewBill = useCallback(() => {
    if (unfinishedDrafts.length > 0) {
      setUnfinishedPromptOpen(true)
      return
    }
    setNewBillOpen(true)
  }, [unfinishedDrafts.length])

  const goEmergency = useCallback(() => {
    setEmergencyOpen(true)
  }, [])

  useEffect(() => {
    setHeader({
      title: t('cashier:title'),
      flush: true,
      actions: isReadOnlyViewer ? undefined : (
        <>
          <Button
            type="button"
            variant="other"
            size="sm"
            onClick={() => setPrintBlankKey(Date.now())}
          >
            <SharedIcon name="printer" />
            <span>{t('cashier:printBlankForms')}</span>
          </Button>
          <Button type="button" variant="other" size="sm" onClick={goEmergency}>
            {t('cashier:ws.emergency')}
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
  }, [setHeader, t, isReadOnlyViewer, goNewBill, goEmergency])

  const { data: detail } = useBillDetail(
    normalizedCode,
    clinicId,
    selectedVisitId || null,
  )
  const paymentRequests = useVisitPaymentRequests(
    normalizedCode,
    selectedVisitId,
  )
  const waitingRequest =
    paymentRequests.find((r) => r.state === 'waiting') ?? null
  const latestRequest = paymentRequests[0] ?? null

  const bedData = useVisitBedStays(normalizedCode, selectedVisitId)
  const dayTick = useHospitalDayTick(timeZone)

  useEffect(() => {
    if (!normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .device_settings.get('mm-stopped-waiting')
      .then((rec) => {
        if (!cancelled && Array.isArray(rec?.value)) {
          setStoppedWaitingIds(rec.value.filter((x) => typeof x === 'string'))
        }
      })
    return () => {
      cancelled = true
    }
  }, [normalizedCode])

  useEffect(() => {
    if (locState.pendingVisit) {
      setPendingVisit(locState.pendingVisit)
    } else if (!detail?.visit) {
      setPendingVisit(null)
    }
  }, [selectedVisitId, locState.pendingVisit, detail?.visit])

  useEffect(() => {
    if (!staffId || !selectedVisitId || !draftScreen) {
      setDraftItems([])
      return
    }
    const key = `${staffId}:${selectedVisitId}`
    const applyLoaded = (
      draft: Awaited<ReturnType<typeof readPersonDraft>>,
      isInitial: boolean,
    ) => {
      if (!draft) {
        if (!isInitial) setDraftItems([])
        return
      }
      setDraftItems(
        Array.isArray(draft.data.items)
          ? (draft.data.items as DraftBillItem[])
          : [],
      )
      if (typeof draft.data.buyerName === 'string') {
        setBuyerName(draft.data.buyerName)
      }
      if (
        draft.data.pendingVisit &&
        typeof draft.data.pendingVisit === 'object'
      ) {
        setPendingVisit(draft.data.pendingVisit as PendingVisitMeta)
      }
    }
    let cancelled = false
    if (draftLoadedRef.current !== key) {
      draftLoadedRef.current = key
      void readPersonDraft(normalizedCode, staffId, draftScreen).then((d) => {
        if (!cancelled) applyLoaded(d, true)
      })
    }
    const unsub = subscribeDraftsChanges(normalizedCode, () => {
      if (localDraftWriteInFlightRef.current > 0) return
      void readPersonDraft(normalizedCode, staffId, draftScreen).then((d) => {
        if (!cancelled) applyLoaded(d, false)
      })
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [normalizedCode, staffId, selectedVisitId, draftScreen])

  useEffect(() => {
    const savedIds = new Set((detail?.billItems ?? []).map((i) => i.id))
    if (savedIds.size === 0) return
    setDraftItems((prev) => {
      const next = prev.filter((item) => !savedIds.has(item.id))
      return next.length === prev.length ? prev : next
    })
  }, [detail?.billItems])

  const persistDraft = useCallback(
    (nextItems: DraftBillItem[], nextBuyerName: string) => {
      if (!staffId || !draftScreen) return
      const gen = ++draftGenRef.current
      localDraftWriteInFlightRef.current += 1
      draftWriteQueueRef.current = draftWriteQueueRef.current
        .then(async () => {
          if (draftGenRef.current !== gen) return
          if (nextItems.length === 0 && !nextBuyerName.trim()) {
            await clearPersonDraft(normalizedCode, staffId, draftScreen)
            return
          }
          await savePersonDraft(normalizedCode, staffId, draftScreen, {
            items: nextItems,
            buyerName: nextBuyerName,
            ...(pendingVisit && !detail?.visit ? { pendingVisit } : {}),
          })
        })
        .catch(() => undefined)
        .finally(() => {
          localDraftWriteInFlightRef.current = Math.max(
            0,
            localDraftWriteInFlightRef.current - 1,
          )
        })
    },
    [normalizedCode, staffId, draftScreen, pendingVisit, detail?.visit],
  )

  const visit = detail?.visit ?? null
  const isAdmitted = Boolean(visit?.admitted_at && !visit?.discharged_at)
  const isDischarged = Boolean(visit?.discharged_at)
  const isWalkIn = Boolean(visit?.is_walk_in ?? pendingVisit?.is_walk_in)
  const isEmergency = Boolean(visit?.is_emergency ?? pendingVisit?.is_emergency)
  const activeBedStay = (bedData?.stays ?? [])
    .filter((b) => b.ended_at === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]
  const roomRule = (visit?.room_charge_rule ??
    clinic?.room_charge_rule ??
    'per_night') as RoomChargeRule

  const liveRoomCharges = useMemo(() => {
    if (!isAdmitted || !visit?.admitted_at || !bedData) return null
    return computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: new Date().toISOString(),
      rule: roomRule,
      timeZone,
      bedStays: bedData.stays.map((s) => ({
        ...s,
        room_name: bedData.roomNames.get(s.room_service_id) ?? '',
      })),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmitted, visit?.admitted_at, bedData, roomRule, timeZone, dayTick])

  const pendingPatientInfo = usePendingBillPatientInfo(
    normalizedCode,
    clinicId,
    !visit ? pendingVisit?.patient_id : null,
  )
  const activePatient = detail?.patient ?? pendingPatientInfo?.patient ?? null
  const earlierVisits = useEarlierVisitsForPatient(
    normalizedCode,
    activePatient?.id,
    selectedVisitId,
  )

  const { options: catalogOptions } = useCatalogSearchForBill(
    normalizedCode,
    clinicId,
    itemSearchQuery,
    { onlyProducts: isWalkIn },
  )

  const addOptionToDraft = useCallback(
    (opt: CatalogBillItemOption, opts?: { skipStockWarn?: boolean }) => {
      if (opt.price === null && !isEmergency && !isAdmitted) {
        appFeedback.showToast({
          tone: 'warn',
          message: t('cashier:bill.cannotAddUnpriced'),
        })
        return
      }
      if (
        !opts?.skipStockWarn &&
        opt.kind === 'product' &&
        (opt.pharmacyStockSmallest ?? 0) <= 0
      ) {
        setOutOfStockOption(opt)
        return
      }
      setDraftItems((prev) => {
        const existingIdx = prev.findIndex(
          (i) =>
            i.kind === opt.kind &&
            (opt.kind === 'service'
              ? i.service_id === opt.serviceId
              : i.product_id === opt.productId && i.unit_name === opt.unitName),
        )
        const next =
          existingIdx >= 0
            ? prev.map((it, idx) =>
                idx === existingIdx ? { ...it, quantity: it.quantity + 1 } : it,
              )
            : [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  kind: opt.kind,
                  service_id: opt.serviceId,
                  product_id: opt.productId,
                  name: opt.name,
                  unit_id: opt.unitId,
                  unit_name: opt.unitName,
                  unit_size: opt.unitSize,
                  units: opt.units,
                  quantity: 1,
                  unit_price: opt.price,
                  given_at: null,
                },
              ]
        persistDraft(next, buyerName)
        return next
      })
    },
    [isEmergency, isAdmitted, t, persistDraft, buyerName],
  )

  const toSerializedDraftItems = useCallback(
    () =>
      draftItems.map((it) => ({
        id: it.id,
        kind: it.kind,
        service_id: it.service_id,
        product_id: it.product_id,
        name: it.name,
        unit_name: it.unit_name,
        unit_size: it.unit_size,
        quantity: it.quantity,
        unit_price: it.unit_price,
        amount: it.unit_price !== null ? it.unit_price * it.quantity : null,
        given_at: it.given_at,
      })),
    [draftItems],
  )

  const saveDraftItemsOnly = useCallback(async () => {
    if (!clinicId || !selectedVisitId || isReadOnlyViewer) return
    if (visit && draftItems.length === 0) return
    if (!visit && !pendingVisit && draftItems.length === 0) return
    draftGenRef.current += 1
    await draftWriteQueueRef.current
    const items = toSerializedDraftItems()
    if (!visit) {
      const opened = await openVisitOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        patientId: pendingVisit?.patient_id ?? null,
        isWalkIn,
        buyerName: isWalkIn ? buyerName.trim() || null : null,
        isEmergency,
        items,
      })
      if (draftScreen) {
        await clearPersonDraft(normalizedCode, staffId, draftScreen)
      }
      setDraftItems([])
      if (opened.visitId !== selectedVisitId) {
        void navigate(
          hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`),
          { replace: true },
        )
      }
      return opened.visitId
    } else if (items.length > 0) {
      await addBillItemsOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        visitId: selectedVisitId,
        items,
      })
    }
    if (draftScreen)
      await clearPersonDraft(normalizedCode, staffId, draftScreen)
    setDraftItems([])
    return selectedVisitId
  }, [
    clinicId,
    selectedVisitId,
    isReadOnlyViewer,
    visit,
    draftItems.length,
    pendingVisit,
    toSerializedDraftItems,
    normalizedCode,
    staffId,
    outletCtx?.activeDeviceId,
    isWalkIn,
    buyerName,
    isEmergency,
    draftScreen,
  ])

  const triggerPrintFromDb = useCallback(
    async (
      kind: 'bill' | 'payment',
      opts?: { payment?: PaymentRecord; isCopy?: boolean },
    ): Promise<boolean> => {
      if (!selectedVisitId) return false
      try {
        const snap = await readBillSnapshotForPrint(
          normalizedCode,
          selectedVisitId,
        )
        if (!snap) return false
        if (kind === 'payment' && opts?.payment) {
          setPrintJob({
            kind: 'payment',
            payment: opts.payment,
            snapshot: snap,
            isCopy: Boolean(opts.isCopy),
            key: Date.now(),
          })
        } else {
          setPrintJob({ kind: 'bill', snapshot: snap, key: Date.now() })
        }
        return true
      } catch {
        return false
      }
    },
    [normalizedCode, selectedVisitId],
  )

  // Keyboard shortcuts: F2 (New bill), F4 (Focus Cash received).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isReadOnlyViewer) return
      if (e.key === 'F2') {
        e.preventDefault()
        goNewBill()
      } else if (e.key === 'F4' && selectedVisitId) {
        e.preventDefault()
        if (isPhoneWidth) setPhoneStep('pay')
        window.setTimeout(() => {
          cashInputRef.current?.focus()
          cashInputRef.current?.select()
        }, 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isReadOnlyViewer, goNewBill, selectedVisitId, isPhoneWidth])

  // Barcode scan routing: inside "Add service or scan" adds to bill; elsewhere asks "Start walk-in sale".
  useEffect(() => {
    if (!clinicId || isReadOnlyViewer) return
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) return
        void findProductOptionByBarcode(normalizedCode, clinicId, ev.code).then(
          (opt) => {
            if (!opt) {
              appFeedback.showScan({
                kind: 'bad',
                title: t('cashier:scan.unknownBarcode', { code: ev.code }),
              })
              return
            }
            const inAddBox =
              document.activeElement === addItemInputRef.current &&
              Boolean(selectedVisitId)
            if (inAddBox) {
              addOptionToDraft(opt)
              appFeedback.showScan({
                kind: 'ok',
                title: t('cashier:scan.addedProduct', {
                  name: opt.displayLabel,
                }),
              })
            } else {
              setScannedWalkIn(opt)
            }
          },
        )
      },
    })
  }, [
    clinicId,
    isReadOnlyViewer,
    normalizedCode,
    selectedVisitId,
    addOptionToDraft,
    t,
  ])

  // Compose bill table rows (saved items + draft items + live room charges).
  const tableRows = useMemo<BillTableRow[]>(() => {
    const savedItems = detail?.billItems ?? []
    const dispenses = detail?.dispenses ?? []
    const takenOffByItem = new Map<string, number>()
    const hasReturnLineIds = new Set<string>()
    for (const it of savedItems) {
      if (it.cancelled_at === null && it.takes_back_item_id) {
        hasReturnLineIds.add(it.takes_back_item_id)
        takenOffByItem.set(
          it.takes_back_item_id,
          (takenOffByItem.get(it.takes_back_item_id) ?? 0) +
            Math.abs(it.quantity),
        )
      }
    }
    const dispByItem = new Map<string, { disp: number; ret: number }>()
    for (const d of dispenses) {
      const cur = dispByItem.get(d.bill_item_id) ?? { disp: 0, ret: 0 }
      if (d.kind === 'dispense') cur.disp += d.quantity
      else cur.ret += d.quantity
      dispByItem.set(d.bill_item_id, cur)
    }
    const saved: BillTableRow[] = savedItems.map((it) => {
      const dSums = dispByItem.get(it.id) ?? { disp: 0, ret: 0 }
      const leftInfo =
        it.kind === 'product' && !it.takes_back_item_id && !it.cancelled_at
          ? computeLeftToDispense({
              itemQuantity: it.quantity,
              unitSize: it.unit_size,
              takenOffUnits: takenOffByItem.get(it.id) ?? 0,
              dispensedSmallest: dSums.disp,
              returnedSmallest: dSums.ret,
            })
          : null
      return {
        id: it.id,
        isDraft: false,
        kind: it.kind,
        productId: it.product_id,
        name: it.name,
        unitName: it.unit_name,
        unitSize: it.unit_size,
        quantity: it.quantity,
        unitPrice: it.unit_price,
        amount: it.amount,
        givenAt: it.given_at,
        createdAt: it.created_at,
        cancelledAt: it.cancelled_at,
        cancelReason: it.cancel_reason,
        takesBackItemId: it.takes_back_item_id ?? null,
        hasReturnLine: hasReturnLineIds.has(it.id),
        netDispensedSmallest: leftInfo?.netDispensedSmallest ?? 0,
        returnedNotTakenOffUnits: leftInfo?.returnedNotTakenOffUnits ?? 0,
        isPending: detail?.pendingItemIds.has(it.id) ?? false,
        isRejected: detail?.rejectedItemIds.has(it.id) ?? false,
      }
    })
    const drafts: BillTableRow[] = draftItems.map((it) => ({
      id: it.id,
      isDraft: true,
      kind: it.kind,
      productId: it.product_id,
      name: it.name,
      unitId: it.unit_id,
      unitName: it.unit_name,
      unitSize: it.unit_size,
      units: it.units,
      quantity: it.quantity,
      unitPrice: it.unit_price,
      amount: it.unit_price !== null ? it.unit_price * it.quantity : null,
      givenAt: it.given_at,
      createdAt: null,
      cancelledAt: null,
      cancelReason: null,
      takesBackItemId: null,
      hasReturnLine: false,
      netDispensedSmallest: 0,
      returnedNotTakenOffUnits: 0,
      isPending: false,
      isRejected: false,
    }))
    const roomRows: BillTableRow[] =
      isAdmitted && liveRoomCharges
        ? liveRoomCharges.lines.map((line) => ({
            id: `room-so-far:${line.bed_stay_id}`,
            isDraft: false,
            kind: 'room' as const,
            name: [line.room_name, line.bed_label].filter(Boolean).join(', '),
            unitName: line.unit_name,
            unitSize: 1,
            quantity: line.quantity,
            unitPrice: line.unit_price,
            amount: line.amount,
            givenAt: line.started_at,
            createdAt: line.started_at,
            cancelledAt: null,
            cancelReason: null,
            takesBackItemId: null,
            hasReturnLine: false,
            netDispensedSmallest: 0,
            returnedNotTakenOffUnits: 0,
            isPending: false,
            isRejected: false,
          }))
        : []
    return [...saved, ...drafts, ...roomRows]
  }, [detail, draftItems, isAdmitted, liveRoomCharges])

  const draftSum = draftItems.reduce(
    (sum, it) =>
      sum + (it.unit_price !== null ? it.unit_price * it.quantity : 0),
    0,
  )
  const draftMissing = draftItems.filter((it) => it.unit_price === null).length
  const combinedTotals = computeBillTotalsWithRoom({
    savedTotal: (detail?.totals?.total ?? 0) + draftSum,
    paid: detail?.totals?.paid ?? 0,
    roomSoFarTotal: isAdmitted ? (liveRoomCharges?.totalAmount ?? 0) : 0,
  })
  const missingPriceCount = (detail?.totals?.missing_prices ?? 0) + draftMissing

  const patientLabel = isWalkIn
    ? buyerName.trim() || visit?.buyer_name || t('cashier:status.walk_in')
    : activePatient?.is_unknown_patient
      ? t('cashier:newPatient.unknownPatient')
      : activePatient?.full_name ||
        (visit
          ? t('cashier:bill.title', { number: visit.visit_number })
          : t('cashier:newBill'))

  const statusBadge =
    missingPriceCount > 0
      ? { tone: 'warn' as const, label: t('cashier:status.price_needed') }
      : visit && isUnpaidWalkIn(visit, combinedTotals.paid)
        ? {
            tone: 'warn' as const,
            label: t('cashier:status.waitingForPayment'),
          }
        : combinedTotals.balance <= 0 &&
            (tableRows.length > 0 || combinedTotals.paid > 0)
          ? { tone: 'ok' as const, label: t('cashier:status.paid') }
          : combinedTotals.paid > 0
            ? { tone: 'warn' as const, label: t('cashier:status.part_paid') }
            : { tone: 'unpaid' as const, label: t('cashier:status.unpaid') }

  const nextBillRow = useMemo(
    () => toPayRows.find((r) => r.visit_id !== selectedVisitId) ?? null,
    [toPayRows, selectedVisitId],
  )
  const nextBillName = nextBillRow
    ? nextBillRow.visit.is_walk_in
      ? nextBillRow.visit.buyer_name || t('cashier:status.walk_in')
      : nextBillRow.patient?.is_unknown_patient
        ? t('cashier:unknownPatient')
        : nextBillRow.patient?.full_name || nextBillRow.visit.visit_number
    : null

  const roomBadgeLabel =
    isAdmitted && activeBedStay
      ? [
          bedData?.roomNames.get(activeBedStay.room_service_id) ?? '',
          activeBedStay.bed_label,
        ]
          .filter(Boolean)
          .join(' · ')
      : null

  const lastStay = (bedData?.stays ?? [])
    .filter((b) => b.ended_at !== b.started_at)
    .at(-1)
  const lastRoomLabel = lastStay
    ? [bedData?.roomNames.get(lastStay.room_service_id), lastStay.bed_label]
        .filter(Boolean)
        .join(' · ')
    : ''
  const billLine = [patientLabel, visit?.visit_number]
    .filter(Boolean)
    .join(' · ')

  /** From cashier/bill/…/admit or …/discharge back to the bill itself. */
  const leaveBillPopup = (state?: { depositMode: boolean }) => {
    void navigate(
      hospitalPath(normalizedCode, `cashier/bill/${routeVisitId}`),
      {
        replace: true,
        state,
      },
    )
  }

  const handleSelectBill = (visitId: string) => {
    setPhoneStep('bill')
    void navigate(hospitalPath(normalizedCode, `cashier/bill/${visitId}`))
  }

  const handleSelectPatientFromSearch = async (patientId: string) => {
    const existing = await findLatestOpenVisitForPatient(
      normalizedCode,
      patientId,
      timeZone,
    )
    if (existing) {
      handleSelectBill(existing.id)
      return
    }
    const newId = crypto.randomUUID()
    void navigate(hospitalPath(normalizedCode, `cashier/bill/${newId}`), {
      state: {
        pendingVisit: {
          patient_id: patientId,
          is_walk_in: false,
          buyer_name: null,
          is_emergency: false,
        },
      },
    })
  }

  const renderPaper = (job: PrintJobState) => {
    if (!clinic) return null
    const snap = job.snapshot
    const snapIsAdmitted = Boolean(
      snap.visit.admitted_at && !snap.visit.discharged_at,
    )
    const snapPatientLabel = snap.visit.is_walk_in
      ? snap.visit.buyer_name?.trim() || t('cashier:status.walk_in')
      : snap.patient?.is_unknown_patient
        ? t('cashier:newPatient.unknownPatient')
        : (snap.patient?.full_name ?? snap.visit.visit_number)
    const snapItems: PaperBillLine[] = snap.billItems
      .filter((it: BillItemRecord) => job.kind === 'bill' || !it.cancelled_at)
      .map((it) => ({
        id: it.id,
        name: it.name,
        unitLabel: it.unit_name,
        unitSize: it.unit_size,
        quantity: it.quantity,
        unitPrice: it.unit_price,
        amount: it.amount,
        cancelled: Boolean(it.cancelled_at),
        isRoom: it.kind === 'room',
        isProduct: it.kind === 'product',
      }))

    if (job.kind === 'payment') {
      const pay = job.payment
      const payIdx = snap.payments.findIndex((p) => p.id === pay.id)
      const paidUpToNow =
        payIdx >= 0
          ? snap.payments
              .slice(0, payIdx + 1)
              .reduce((sum, p) => sum + p.amount, 0)
          : snap.totals.paid
      const paidBefore =
        pay.kind === 'payment' || pay.kind === 'deposit'
          ? paidUpToNow - pay.amount
          : snap.totals.paid
      return (
        <ReceiptPaper
          header={{
            hospitalName: clinic.name,
            address: clinic.address,
            phone: clinic.phone,
            footer: clinic.receipt_footer,
            isTestData: clinic.is_sample,
            isCopy: job.isCopy,
          }}
          title={
            pay.kind === 'refund'
              ? t('cashier:paper.refundTitle')
              : pay.kind === 'correction'
                ? t('cashier:paper.correctionTitle')
                : t('cashier:paper.receiptTitle')
          }
          receiptNumber={pay.receipt_number}
          visitNumber={snap.visit.visit_number}
          patientLabel={snapPatientLabel}
          patientNumber={snap.patient?.patient_number ?? null}
          dateLabel={formatDateTime(pay.taken_at, lang, timeZone)}
          cashierName={snap.staffNames[pay.created_by] ?? staffName}
          currency={currency}
          methodLabel={paymentMethodLabel(t, pay.method)}
          reference={pay.reference}
          reason={pay.reason}
          amount={pay.amount}
          paidBefore={paidBefore}
          isRefundSlip={pay.kind === 'refund'}
          items={
            pay.kind === 'refund' || pay.kind === 'correction' || job.isCopy
              ? undefined
              : snapItems
          }
          notFinalNote={snapIsAdmitted}
          total={snap.totals.total}
          paid={paidUpToNow}
          balance={snap.totals.total - paidUpToNow}
        />
      )
    }

    return (
      <ReceiptPaper
        header={{
          hospitalName: clinic.name,
          address: clinic.address,
          phone: clinic.phone,
          footer: clinic.receipt_footer,
          isTestData: clinic.is_sample,
        }}
        title={t('cashier:paper.billTitle')}
        visitNumber={snap.visit.visit_number}
        patientLabel={snapPatientLabel}
        patientNumber={snap.patient?.patient_number ?? null}
        dateLabel={formatDate(snap.visit.opened_at, lang, timeZone)}
        cashierName={staffName}
        currency={currency}
        items={snapItems}
        notFinalNote={snapIsAdmitted}
        total={snap.totals.total}
        paid={snap.totals.paid}
        balance={snap.totals.balance}
      />
    )
  }

  // Rule 13: Office/Viewer read-only bill view (wide middle panel only with back link).
  if (isReadOnlyViewer) {
    return (
      <Workspace>
        <BillDetailsPanel
          readOnly
          backLabel={t('cashier:ws.backToReport')}
          onBack={() => void navigate(-1)}
          currency={currency}
          lang={lang}
          timeZone={timeZone}
          visit={visit}
          patient={activePatient}
          patientLabel={patientLabel}
          statusBadge={statusBadge}
          isAdmitted={isAdmitted}
          isDischarged={isDischarged}
          roomBadgeLabel={roomBadgeLabel}
          tableRows={tableRows}
          payments={detail?.payments ?? []}
          earlierVisits={earlierVisits}
          billTotal={combinedTotals.total}
          paidTotal={combinedTotals.paid}
          olderDebtTotal={0}
          oldestDebtVisitId={null}
          canEditBill={false}
          canAdmit={false}
          canAttachPatient={false}
          canSetPrice={false}
          canCancelItem={false}
          canTakeOffReturn={false}
          canTakePayment={false}
          canRefundOrCorrect={false}
          isWalkIn={isWalkIn}
          isEmergency={isEmergency}
          searchQuery=""
          onSearchQueryChange={() => undefined}
          catalogOptions={[]}
          onAddCatalogOption={() => undefined}
          onChangeDraftQty={() => undefined}
          onRemoveDraftRow={() => undefined}
          onCancelItem={() => undefined}
          onSetPrice={() => undefined}
          onTakeOffReturn={() => undefined}
          onPrintBill={() => void triggerPrintFromDb('bill')}
          onPrintPayment={(pay) =>
            void triggerPrintFromDb('payment', { payment: pay, isCopy: true })
          }
          onRefundPayment={() => undefined}
          onCorrectPayment={() => undefined}
          onOpenPatientDetails={() => undefined}
          onOpenAdmit={() => undefined}
          onOpenChangeBed={() => undefined}
          onOpenDischarge={() => undefined}
          onOpenUndoDischarge={() => undefined}
          onOpenWhoIsPatient={() => undefined}
          onOpenPaymentEarlier={() => undefined}
          onOpenEarlierVisit={handleSelectBill}
          onViewDebt={() => undefined}
        />
        <PrintPortal
          triggerKey={printJob?.key ?? null}
          onAfterPrint={() => setPrintJob(null)}
        >
          {printJob ? renderPaper(printJob) : null}
        </PrintPortal>
      </Workspace>
    )
  }

  return (
    <>
      <Workspace ariaLabel={t('cashier:title')}>
        <BillingQueuePanel
          currency={currency}
          lang={lang}
          timeZone={timeZone}
          toPayRows={toPayRows}
          recentRows={recentRows}
          unfinishedDrafts={unfinishedDrafts}
          selectedVisitId={selectedVisitId}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          sort={sort}
          onSortChange={setSort}
          query={queueQuery}
          onQueryChange={setQueueQuery}
          searchPatients={searchData.patients}
          searchReceipts={searchData.receipts}
          searchLoading={searchData.loading}
          loading={todayLoading}
          onSelectBill={handleSelectBill}
          onSelectDraft={handleSelectBill}
          onSelectPatient={(pid) => void handleSelectPatientFromSearch(pid)}
          className={
            (isPhoneWidth || isTabletSplit) && selectedVisitId
              ? 'hidden'
              : undefined
          }
        />

        <BillDetailsPanel
          currency={currency}
          lang={lang}
          timeZone={timeZone}
          backLabel={isPhoneWidth ? t('cashier:ws.backToQueue') : undefined}
          onBack={
            isPhoneWidth
              ? () => {
                  setPhoneStep('bill')
                  void navigate(hospitalPath(normalizedCode, 'cashier'))
                }
              : undefined
          }
          onGoToPayment={
            isPhoneWidth && selectedVisitId && canTakePayment
              ? () => setPhoneStep('pay')
              : undefined
          }
          visit={visit}
          patient={activePatient}
          patientLabel={patientLabel}
          statusBadge={statusBadge}
          isAdmitted={isAdmitted}
          isDischarged={isDischarged}
          roomBadgeLabel={roomBadgeLabel}
          tableRows={tableRows}
          payments={detail?.payments ?? []}
          earlierVisits={earlierVisits}
          billTotal={combinedTotals.total}
          paidTotal={combinedTotals.paid}
          olderDebtTotal={
            detail?.olderDebtTotal ?? pendingPatientInfo?.olderDebtTotal ?? 0
          }
          oldestDebtVisitId={
            detail?.oldestDebtVisitId ??
            pendingPatientInfo?.oldestDebtVisitId ??
            null
          }
          canEditBill={canEditBill}
          canAdmit={canAdmit}
          canAttachPatient={
            canEditBill &&
            !isWalkIn &&
            Boolean(activePatient?.is_unknown_patient)
          }
          canSetPrice={canSetPrice}
          canCancelItem={canCancelItem}
          canTakeOffReturn={canTakeOffReturn}
          canTakePayment={canTakePayment}
          canRefundOrCorrect={canTakePayment}
          isWalkIn={isWalkIn}
          isEmergency={isEmergency}
          searchQuery={itemSearchQuery}
          onSearchQueryChange={setItemSearchQuery}
          catalogOptions={catalogOptions}
          onAddCatalogOption={(opt) => addOptionToDraft(opt)}
          onChangeDraftQty={(rowId, nextQty) => {
            setDraftItems((prev) => {
              const next = prev.map((it) =>
                it.id === rowId ? { ...it, quantity: nextQty } : it,
              )
              persistDraft(next, buyerName)
              return next
            })
          }}
          onRemoveDraftRow={(rowId) => {
            setDraftItems((prev) => {
              const next = prev.filter((it) => it.id !== rowId)
              persistDraft(next, buyerName)
              return next
            })
          }}
          onCancelItem={(row) => setCancelTarget(row)}
          onSetPrice={(row) => setSetPriceTarget(row)}
          onTakeOffReturn={(row) => {
            if (!visit) return
            void runLocked(async () => {
              await recordBillTakeOffReturnOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                payload: {
                  id: crypto.randomUUID(),
                  visit_id: visit.id,
                  takes_back_item_id: row.id,
                  quantity: row.returnedNotTakenOffUnits,
                },
              })
            })
          }}
          onPrintBill={() => {
            void runLocked(async () => {
              await saveDraftItemsOnly()
              await triggerPrintFromDb('bill')
            })
          }}
          onPrintPayment={(pay) =>
            void triggerPrintFromDb('payment', { payment: pay, isCopy: true })
          }
          onRefundPayment={(pay) => setRefundTarget(pay)}
          onCorrectPayment={(pay) => setCorrectTarget(pay)}
          onOpenPatientDetails={() => {
            if (activePatient) {
              void navigate(
                hospitalPath(normalizedCode, `patients/${activePatient.id}`),
              )
            }
          }}
          onOpenAdmit={() => {
            void runLocked(async () => {
              await saveDraftItemsOnly()
              void navigate(
                hospitalPath(
                  normalizedCode,
                  `cashier/bill/${selectedVisitId}/admit`,
                ),
              )
            })
          }}
          onOpenChangeBed={() => setChangeBedOpen(true)}
          onOpenDischarge={() => {
            void runLocked(async () => {
              await saveDraftItemsOnly()
              void navigate(
                hospitalPath(
                  normalizedCode,
                  `cashier/bill/${selectedVisitId}/discharge`,
                ),
              )
            })
          }}
          onOpenUndoDischarge={() => setUndoDischargeOpen(true)}
          onOpenWhoIsPatient={() => setWhoIsOpen(true)}
          onOpenPaymentEarlier={() => setPaymentEarlierOpen(true)}
          onOpenEarlierVisit={handleSelectBill}
          onViewDebt={() => {
            const target =
              detail?.oldestDebtVisitId ?? pendingPatientInfo?.oldestDebtVisitId
            if (target) handleSelectBill(target)
          }}
          addItemInputRef={addItemInputRef}
          className={
            isPhoneWidth && (!selectedVisitId || phoneStep === 'pay')
              ? 'hidden'
              : undefined
          }
        />

        {selectedVisitId ? (
          <ReceivePaymentPanel
            visitId={selectedVisitId}
            currency={currency}
            lang={lang}
            clinicMethods={clinicMethods}
            requestMethods={clinic?.payment_request_methods ?? []}
            isOnline={syncSnap.online}
            isSample={Boolean(clinic?.is_sample)}
            patientPhone={activePatient?.phone ?? null}
            amountDue={combinedTotals.balance}
            missingPriceCount={missingPriceCount}
            isWalkIn={isWalkIn}
            isEmergency={isEmergency}
            isAdmitted={isAdmitted}
            depositMode={Boolean(locState.depositMode)}
            waitingRequest={waitingRequest}
            latestRequest={latestRequest}
            stoppedWaitingIds={stoppedWaitingIds}
            checkingReq={checkingReq}
            savedState={savedState}
            nextBillName={nextBillName}
            canDispenseNow={
              canDispense && (detail?.totals?.drugs_to_give ?? 0) > 0
            }
            submitting={submitting}
            cashInputRef={cashInputRef}
            onSavePayment={async ({
              amount,
              method,
              reference,
              changeGiven,
            }) => {
              await runLocked(async () => {
                draftGenRef.current += 1
                await draftWriteQueueRef.current
                const saved = await saveDraftAndRecordPaymentOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  visitId: selectedVisitId,
                  draftItems: toSerializedDraftItems(),
                  payment: {
                    kind: isAdmitted ? 'deposit' : 'payment',
                    method,
                    amount,
                    reference,
                    takenAt: new Date().toISOString(),
                  },
                  clearDraftScreen: draftScreen,
                  pendingVisit:
                    !visit && pendingVisit
                      ? {
                          patient_id: pendingVisit.patient_id,
                          is_walk_in: pendingVisit.is_walk_in,
                          buyer_name: isWalkIn
                            ? buyerName.trim() || null
                            : null,
                          is_emergency: pendingVisit.is_emergency,
                        }
                      : undefined,
                })
                setDraftItems([])
                const printed = await triggerPrintFromDb('payment', {
                  payment: saved.payment,
                  isCopy: false,
                })
                setSavedState({
                  payment: saved.payment,
                  changeGiven,
                  printFailed: !printed,
                })
              })
            }}
            onSendMobileRequest={async ({
              method,
              amount,
              phone,
              confirmReplace,
            }) => {
              const devId = outletCtx?.activeDeviceId ?? ''
              if (!devId) {
                return {
                  ok: false,
                  error: t('cashier:bill.mobileMoney.errors.missing_device'),
                }
              }
              await saveDraftItemsOnly()
              const synced = await waitForVisitOpsSynced(
                normalizedCode,
                selectedVisitId,
              )
              if (!synced.ok) {
                return {
                  ok: false,
                  error: t(`cashier:bill.mobileMoney.errors.${synced.error}`, {
                    defaultValue: t(
                      'cashier:bill.mobileMoney.errors.request_failed',
                    ),
                  }),
                }
              }
              const res = await startMobileMoneyRequest({
                id: crypto.randomUUID(),
                hospitalCode: normalizedCode,
                staffId,
                deviceId: devId,
                visitId: selectedVisitId,
                method,
                amount,
                phone,
                confirmReplace,
              })
              if (!res.ok) {
                return {
                  ok: false,
                  error: t(`cashier:bill.mobileMoney.errors.${res.error}`, {
                    defaultValue: t(
                      'cashier:bill.mobileMoney.errors.request_failed',
                    ),
                  }),
                }
              }
              return { ok: true }
            }}
            onCheckRequest={async (reqId) => {
              setCheckingReq(true)
              try {
                await checkMobileMoneyRequest({
                  hospitalCode: normalizedCode,
                  staffId,
                  requestId: reqId,
                })
              } finally {
                setCheckingReq(false)
              }
            }}
            onStopWaiting={async (reqId) => {
              const next = Array.from(new Set([...stoppedWaitingIds, reqId]))
              setStoppedWaitingIds(next)
              await getHospitalDb(normalizedCode).device_settings.put({
                key: 'mm-stopped-waiting',
                value: next,
              })
            }}
            onPrintReceiptAgain={() => {
              if (!savedState) return
              void triggerPrintFromDb('payment', {
                payment: savedState.payment,
                isCopy: true,
              })
            }}
            onNextBill={() => {
              setSavedState(null)
              if (nextBillRow) handleSelectBill(nextBillRow.visit_id)
              else void navigate(hospitalPath(normalizedCode, 'cashier'))
            }}
            onTakeRest={() => setSavedState(null)}
            onDispenseNow={() =>
              void navigate(
                hospitalPath(
                  normalizedCode,
                  `pharmacy/dispense/${selectedVisitId}`,
                ),
              )
            }
            onPayLater={() => {
              void runLocked(async () => {
                await saveDraftItemsOnly()
                if (nextBillRow) handleSelectBill(nextBillRow.visit_id)
                else void navigate(hospitalPath(normalizedCode, 'cashier'))
              })
            }}
            headerBackLabel={
              isPhoneWidth
                ? t('cashier:ws.billDetails')
                : isTabletSplit
                  ? t('cashier:ws.backToQueue')
                  : undefined
            }
            onHeaderBack={
              isPhoneWidth
                ? () => setPhoneStep('bill')
                : isTabletSplit
                  ? () => void navigate(hospitalPath(normalizedCode, 'cashier'))
                  : undefined
            }
            onBackToQueue={() => {
              setSavedState(null)
              setPhoneStep('queue')
              void navigate(hospitalPath(normalizedCode, 'cashier'))
            }}
            onReturnToAdmitted={
              locState.returnToAdmitted
                ? () =>
                    void navigate(
                      hospitalPath(
                        normalizedCode,
                        `admitted/${locState.returnToAdmitted}`,
                      ),
                    )
                : undefined
            }
            className={
              isPhoneWidth && phoneStep !== 'pay' ? 'hidden' : undefined
            }
          />
        ) : null}
      </Workspace>

      <Suspense fallback={null}>
        <StartWalkInScanPopup
          option={scannedWalkIn}
          currency={currency}
          submitting={submitting}
          onClose={() => setScannedWalkIn(null)}
          onConfirm={() => {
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
              handleSelectBill(opened.visitId)
            })
          }}
        />

        <InsufficientStockPopup
          itemName={outOfStockOption?.displayLabel ?? null}
          onClose={() => setOutOfStockOption(null)}
          onAddAnyway={() => {
            if (outOfStockOption) {
              addOptionToDraft(outOfStockOption, { skipStockWarn: true })
            }
            setOutOfStockOption(null)
          }}
        />

        <CancelItemPopup
          itemName={cancelTarget?.name ?? null}
          submitting={submitting}
          onClose={() => setCancelTarget(null)}
          onConfirm={(reason) => {
            if (!cancelTarget) return
            const id = cancelTarget.id
            void runLocked(async () => {
              await cancelBillItemOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                billItemId: id,
                reason,
              })
              setCancelTarget(null)
            })
          }}
        />

        <SetMissingPricePopup
          itemName={setPriceTarget?.name ?? null}
          currency={currency}
          submitting={submitting}
          onClose={() => setSetPriceTarget(null)}
          onConfirm={(unitPrice) => {
            if (!setPriceTarget) return
            const id = setPriceTarget.id
            void runLocked(async () => {
              await setBillItemPriceOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                billItemId: id,
                unitPrice,
              })
              setSetPriceTarget(null)
            })
          }}
        />

        <PaymentEarlierPopup
          open={paymentEarlierOpen}
          currency={currency}
          timeZone={timeZone}
          clinicMethods={clinicMethods}
          balance={combinedTotals.balance}
          isAdmitted={isAdmitted}
          submitting={submitting}
          onClose={() => setPaymentEarlierOpen(false)}
          onSave={async ({ amount, method, reference, takenAtIso }) => {
            await runLocked(async () => {
              const saved = await saveDraftAndRecordPaymentOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                visitId: selectedVisitId,
                draftItems: [],
                payment: {
                  kind: isAdmitted ? 'deposit' : 'payment',
                  method,
                  amount,
                  reference,
                  takenAt: takenAtIso,
                },
                clearDraftScreen: draftScreen,
              })
              setPaymentEarlierOpen(false)
              await triggerPrintFromDb('payment', {
                payment: saved.payment,
                isCopy: false,
              })
            })
          }}
        />

        {undoDischargeOpen ? (
          <LazyUndoDischargePopup
            subtitle={billLine}
            previousRoom={lastRoomLabel}
            submitting={submitting}
            onClose={() => setUndoDischargeOpen(false)}
            onConfirm={(reason) => {
              void runLocked(async () => {
                await undoDischargeOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  visitId: selectedVisitId,
                  reason,
                })
                setUndoDischargeOpen(false)
              })
            }}
          />
        ) : null}

        {refundTarget && visit ? (
          <RefundPaymentDialog
            open
            onOpenChange={(open) => {
              if (!open) setRefundTarget(null)
            }}
            payment={refundTarget}
            remainingRefundable={
              computePaymentRefundEligibility(
                refundTarget,
                detail?.payments ?? [],
              ).remainingRefundable
            }
            visitBalance={combinedTotals.balance}
            clinicMethods={clinicMethods}
            currency={currency}
            onConfirmRefund={async ({ method, amount, reason }) => {
              const res = await refundPaymentOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                visitId: visit.id,
                correctsPaymentId: refundTarget.id,
                method,
                amount,
                reason,
              })
              setRefundTarget(null)
              await triggerPrintFromDb('payment', {
                payment: res.refund,
                isCopy: false,
              })
            }}
          />
        ) : null}

        {correctTarget && visit ? (
          <CorrectPaymentDialog
            open
            onOpenChange={(open) => {
              if (!open) setCorrectTarget(null)
            }}
            payment={correctTarget}
            visitBalance={detail?.totals?.balance ?? 0}
            clinicMethods={clinicMethods}
            currency={currency}
            onConfirmCorrect={async ({
              newAmount,
              newMethod,
              newReference,
              reason,
            }) => {
              const res = await correctPaymentOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                visitId: visit.id,
                correctsPaymentId: correctTarget.id,
                newMethod,
                newAmount,
                newReference,
                reason,
              })
              setCorrectTarget(null)
              await triggerPrintFromDb('payment', {
                payment: res.replacement ?? res.correction,
                isCopy: false,
              })
            }}
          />
        ) : null}

        <WhoIsPatientDialog
          open={whoIsOpen}
          onOpenChange={setWhoIsOpen}
          hospitalCode={normalizedCode}
          excludePatientId={visit?.patient_id ?? activePatient?.id ?? null}
          onPickExisting={async (targetPatientId) => {
            if (!visit) return
            await moveVisitOp({
              hospitalCode: normalizedCode,
              clinicId,
              staffId,
              deviceId: outletCtx?.activeDeviceId,
              visitId: visit.id,
              targetPatientId,
            })
            setWhoIsOpen(false)
          }}
          onRegisterNew={async ({ fullName, phone, sex }) => {
            if (!visit) return
            const newPtId = crypto.randomUUID()
            await enqueueAndApplyOp(normalizedCode, {
              type: 'patient.create',
              clinicId,
              deviceId: outletCtx?.activeDeviceId,
              maker: {
                staffId,
                fullName: staffName || 'Cashier',
                username: staffUsername || 'cashier',
              },
              expectNewRecord: true,
              payload: {
                id: newPtId,
                full_name: fullName,
                phone,
                sex,
                birth_date: null,
                birth_date_is_estimated: false,
                is_unknown_patient: false,
              },
            })
            await moveVisitOp({
              hospitalCode: normalizedCode,
              clinicId,
              staffId,
              deviceId: outletCtx?.activeDeviceId,
              visitId: visit.id,
              targetPatientId: newPtId,
            })
            setWhoIsOpen(false)
          }}
        />

        {changeBedOpen &&
        isAdmitted &&
        activeBedStay &&
        visit?.admitted_at &&
        bedData ? (
          <LazyChangeBedDialog
            subtitle={billLine}
            onClose={() => setChangeBedOpen(false)}
            hospitalCode={normalizedCode}
            clinicId={clinicId}
            visitId={selectedVisitId}
            admittedAt={visit.admitted_at}
            rule={roomRule}
            timeZone={timeZone}
            currency={currency}
            allStays={bedData.stays}
            roomNames={bedData.roomNames}
            currentStay={activeBedStay}
            submitting={submitting}
            onConfirm={({ roomServiceId, bedLabel, changedAt }) => {
              void runLocked(async () => {
                await changeBedOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  visitId: selectedVisitId,
                  roomServiceId,
                  bedLabel,
                  changedAt,
                })
                setChangeBedOpen(false)
              })
            }}
          />
        ) : null}

        {initialPopup === 'admit' && routeVisitId && canAdmit && !isAdmitted ? (
          <LazyAdmitPatientPopup
            hospitalCode={normalizedCode}
            visitId={routeVisitId}
            onClose={() => leaveBillPopup()}
            onAdmitted={(takeDeposit) =>
              leaveBillPopup(takeDeposit ? { depositMode: true } : undefined)
            }
          />
        ) : null}

        {initialPopup === 'discharge' && routeVisitId && canAdmit ? (
          <LazyDischargePatientPopup
            hospitalCode={normalizedCode}
            visitId={routeVisitId}
            onClose={() => leaveBillPopup()}
            onDischarged={() => leaveBillPopup()}
          />
        ) : null}

        {newBillOpen ? (
          <LazyNewBillPopup
            open
            hospitalCode={normalizedCode}
            clinicId={clinicId}
            currency={currency}
            timeZone={timeZone}
            staffId={staffId}
            staffName={staffName || 'Cashier'}
            staffUsername={staffUsername || 'cashier'}
            deviceId={outletCtx?.activeDeviceId}
            onClose={() => {
              setNewBillOpen(false)
              if (initialPopup === 'new') {
                void navigate(hospitalPath(normalizedCode, 'cashier'), {
                  replace: true,
                })
              }
            }}
            onOpenedBill={(visitId, goToPayment) => {
              setNewBillOpen(false)
              void navigate(
                hospitalPath(normalizedCode, `cashier/bill/${visitId}`),
                goToPayment ? { state: { openTakePayment: true } } : undefined,
              )
              if (goToPayment) {
                window.setTimeout(() => {
                  cashInputRef.current?.focus()
                }, 80)
              }
            }}
          />
        ) : null}

        {emergencyOpen ? (
          <LazyEmergencyBillPopup
            open
            hospitalCode={normalizedCode}
            clinicId={clinicId}
            currency={currency}
            timeZone={timeZone}
            staffId={staffId}
            deviceId={outletCtx?.activeDeviceId}
            onClose={() => {
              setEmergencyOpen(false)
              if (initialPopup === 'emergency') {
                void navigate(hospitalPath(normalizedCode, 'cashier'), {
                  replace: true,
                })
              }
            }}
            onSaved={(visitId) => {
              setEmergencyOpen(false)
              handleSelectBill(visitId)
            }}
          />
        ) : null}

        {unfinishedPromptOpen && unfinishedDrafts[0] ? (
          <LazyUnfinishedBillPopup
            draft={unfinishedDrafts[0]}
            onClose={() => setUnfinishedPromptOpen(false)}
            onContinue={() => {
              const target = unfinishedDrafts[0]!.visitId
              setUnfinishedPromptOpen(false)
              handleSelectBill(target)
            }}
            onStartAnother={() => {
              setUnfinishedPromptOpen(false)
              setNewBillOpen(true)
            }}
          />
        ) : null}
      </Suspense>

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

      <PrintPortal
        triggerKey={printJob?.key ?? null}
        onAfterPrint={() => setPrintJob(null)}
      >
        {printJob ? renderPaper(printJob) : null}
      </PrintPortal>
    </>
  )
}
