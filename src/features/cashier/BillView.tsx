import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import {
  ReceiptPaper,
  type PaperBillLine,
} from '@/components/shared/paper/ReceiptPaper'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel, type SidePanelFact } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalDayTick, useVisitBedStays } from '@/db/admission'
import {
  findProductOptionByBarcode,
  readBillSnapshotForPrint,
  useBillDetail,
  useCatalogSearchForBill,
  usePendingBillPatientInfo,
  useVisitPaymentRequests,
  type CatalogBillItemOption,
  type PrintBillSnapshot,
} from '@/db/cashier'
import { getHospitalDb, subscribeDraftsChanges } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import type {
  BillItemRecord,
  PaymentRecord,
  ProductUnitRecord,
} from '@/db/types'
import {
  billStatusTone,
  paymentMethodLabel,
} from '@/features/cashier/cashierFormat'
import { ChangeBedDialog } from '@/features/cashier/ChangeBedDialog'
import { CorrectPaymentDialog } from '@/features/cashier/CorrectPaymentDialog'
import { PaymentSavedDialog } from '@/features/cashier/PaymentSavedDialog'
import { RefundPaymentDialog } from '@/features/cashier/RefundPaymentDialog'
import { TakePaymentDialog } from '@/features/cashier/TakePaymentDialog'
import { WhoIsPatientDialog } from '@/features/cashier/WhoIsPatientDialog'
import {
  datePartsInTimeZone,
  dateTimeInputPartsInTimeZone,
  formatDate,
  formatDateTime,
  formatTime,
  localHospitalDateTimeToIso,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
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
import { ageFromBirthDate } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'
import { computeLeftToDispense, resolveUnitSellingPrice } from '@/rules/stock'
import { changeBedOp, undoDischargeOp } from '@/sync/admissionApply'
import {
  addBillItemsOp,
  cancelBillItemOp,
  correctPaymentOp,
  moveVisitOp,
  refundPaymentOp,
  saveDraftAndRecordPaymentOp,
  setBillItemPriceOp,
} from '@/sync/cashierOps'
import {
  checkMobileMoneyRequest,
  startMobileMoneyRequest,
  waitForVisitOpsSynced,
} from '@/sync/mobileMoney'
import { useSyncSnapshot } from '@/sync/receiver'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'
import { recordBillTakeOffReturnOp } from '@/sync/stockApply'

interface DraftBillItem {
  id: string
  kind: 'service' | 'product'
  service_id: string | null
  product_id: string | null
  name: string
  unit_id?: string
  unit_name: string
  unit_size: number
  units?: ProductUnitRecord[]
  quantity: number
  unit_price: number | null
  given_at: string | null
}

interface BillTableRow {
  id: string
  isDraft: boolean
  kind: 'service' | 'product' | 'room'
  productId?: string | null
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  units?: ProductUnitRecord[]
  quantity: number
  unitPrice: number | null
  amount: number | null
  givenAt: string | null
  createdAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  takesBackItemId: string | null
  hasReturnLine: boolean
  netDispensedSmallest: number
  returnedNotTakenOffUnits: number
  isPending: boolean
  isRejected: boolean
}

interface BillOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

interface PendingVisitMeta {
  patient_id: string | null
  is_walk_in: boolean
  buyer_name: string | null
  is_emergency: boolean
  opened_at?: string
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

export function BillView() {
  const { code = '', visitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const locationPendingVisit = (
    location.state as { pendingVisit?: PendingVisitMeta } | null
  )?.pendingVisit
  const outletCtx = useOutletContext<BillOutletContext | undefined>()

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
  const canSetPrice = roleAllowsAction(staffRoles, 'bill.set_price')
  const canEditBill =
    staffRoles.length === 0 || roleAllowsAction(staffRoles, 'bill.add_items')
  const canAdmit =
    staffRoles.length === 0 || roleAllowsAction(staffRoles, 'visit.admit')
  const canTakePayment =
    staffRoles.length === 0 || roleAllowsAction(staffRoles, 'payment.record')
  const canCancelItem =
    staffRoles.length === 0 || roleAllowsAction(staffRoles, 'bill.cancel_item')
  const canTakeOffReturn =
    staffRoles.length === 0 ||
    roleAllowsAction(staffRoles, 'bill.take_off_return')
  const canDispense = roleAllowsAction(staffRoles, 'dispense.record')

  const { data: detail, loading } = useBillDetail(
    normalizedCode,
    clinicId,
    visitId,
  )
  const paymentRequests = useVisitPaymentRequests(normalizedCode, visitId)
  const waitingRequest =
    paymentRequests.find((r) => r.state === 'waiting') ?? null
  const latestRequest = paymentRequests[0] ?? null
  const [stoppedWaitingIds, setStoppedWaitingIds] = useState<string[]>([])
  const [checkingReq, setCheckingReq] = useState(false)
  const seenWaitingReqIdsRef = useRef<Set<string>>(new Set())
  const autoOpenedPaidReqIdsRef = useRef<Set<string>>(new Set())
  const waitingToastReqIdRef = useRef<string | null>(null)
  const requestSectionRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!waitingRequest) return
    seenWaitingReqIdsRef.current.add(waitingRequest.id)
  }, [waitingRequest])

  // Load persisted "Stop waiting" muted ids for this computer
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

  // When a waiting request turns paid (or finishes) while viewing this bill, clear waiting toast & open PaymentSavedDialog on paid
  useEffect(() => {
    if (waitingToastReqIdRef.current) {
      const tracked = paymentRequests.find(
        (r) => r.id === waitingToastReqIdRef.current,
      )
      if (tracked && tracked.state !== 'waiting') {
        waitingToastReqIdRef.current = null
        appFeedback.clear()
      }
    }
    if (!detail?.payments) return
    for (const req of paymentRequests) {
      if (
        req.state === 'paid' &&
        req.payment_id &&
        seenWaitingReqIdsRef.current.has(req.id) &&
        !autoOpenedPaidReqIdsRef.current.has(req.id)
      ) {
        const pay = detail.payments.find((p) => p.id === req.payment_id)
        if (pay) {
          autoOpenedPaidReqIdsRef.current.add(req.id)
          setSavedPayment(pay)
        }
      }
    }
  }, [paymentRequests, detail?.payments])

  const handleStopWaiting = async (reqId: string) => {
    const next = Array.from(new Set([...stoppedWaitingIds, reqId]))
    setStoppedWaitingIds(next)
    await getHospitalDb(normalizedCode).device_settings.put({
      key: 'mm-stopped-waiting',
      value: next,
    })
  }

  const handleCheckRequestNow = async (reqId: string) => {
    if (!staffId || checkingReq) return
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
  }
  const bedData = useVisitBedStays(normalizedCode, visitId)
  const dayTick = useHospitalDayTick(timeZone)
  const openPaymentOnMount = Boolean(
    (location.state as { openPayment?: boolean } | null)?.openPayment,
  )
  useEffect(() => {
    if (openPaymentOnMount) setTakePayOpen(true)
  }, [openPaymentOnMount])
  const draftScreen = `bill:${visitId}`

  const [draftItems, setDraftItems] = useState<DraftBillItem[]>([])
  const [buyerName, setBuyerName] = useState('')
  const [pendingVisit, setPendingVisit] = useState<PendingVisitMeta | null>(
    () => locationPendingVisit ?? null,
  )
  const draftLoadedRef = useRef('')
  const draftGenRef = useRef(0)
  const localDraftWriteInFlightRef = useRef(0)
  const draftWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const [searchQuery, setSearchQuery] = useState('')
  const [emergencyDrugWarning, setEmergencyDrugWarning] = useState<
    string | null
  >(null)
  const [outOfStockOption, setOutOfStockOption] =
    useState<CatalogBillItemOption | null>(null)
  const [cancelTarget, setCancelTarget] = useState<BillTableRow | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [setPriceTarget, setSetPriceTarget] = useState<BillTableRow | null>(
    null,
  )
  const [setPriceStr, setSetPriceStr] = useState('')
  const [takePayOpen, setTakePayOpen] = useState(() =>
    Boolean(
      (location.state as { openTakePayment?: boolean } | null)?.openTakePayment,
    ),
  )
  const [savedPayment, setSavedPayment] = useState<PaymentRecord | null>(null)
  const [refundTarget, setRefundTarget] = useState<PaymentRecord | null>(null)
  const [correctTarget, setCorrectTarget] = useState<PaymentRecord | null>(null)
  const [whoIsOpen, setWhoIsOpen] = useState(false)
  const [changeBedOpen, setChangeBedOpen] = useState(false)
  const [undoDischargeOpen, setUndoDischargeOpen] = useState(false)
  const [undoReason, setUndoReason] = useState('')
  const [admittedViewMode, setAdmittedViewMode] = useState<'item' | 'day'>(
    'item',
  )
  const [printJob, setPrintJob] = useState<PrintJobState | null>(null)
  const [givenDateOverride, setGivenDateOverride] = useState<string | null>(
    null,
  )
  const [givenTimeOverride, setGivenTimeOverride] = useState<string | null>(
    null,
  )
  const { submitting, runLocked } = useSubmitLock()

  // Update pendingVisit when navigating between pending bills
  useEffect(() => {
    if (locationPendingVisit) {
      setPendingVisit(locationPendingVisit)
    } else if (!detail?.visit) {
      setPendingVisit(null)
    }
  }, [visitId, locationPendingVisit, detail?.visit])

  // Load persisted draft once per staff + visit and sync updates from other windows (Point 8)
  useEffect(() => {
    if (!staffId || !visitId) return
    const key = `${staffId}:${visitId}`
    const applyLoadedDraft = (
      draft: Awaited<ReturnType<typeof readPersonDraft>>,
      isInitial: boolean,
    ) => {
      if (!draft) {
        if (!isInitial) setDraftItems([])
        return
      }
      const saved = Array.isArray(draft.data.items)
        ? (draft.data.items as DraftBillItem[])
        : []
      setDraftItems(saved)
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
      void readPersonDraft(normalizedCode, staffId, draftScreen).then(
        (draft) => {
          if (!cancelled) applyLoadedDraft(draft, true)
        },
      )
    }

    const unsub = subscribeDraftsChanges(normalizedCode, () => {
      if (localDraftWriteInFlightRef.current > 0) return
      void readPersonDraft(normalizedCode, staffId, draftScreen).then(
        (draft) => {
          if (!cancelled) applyLoadedDraft(draft, false)
        },
      )
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [normalizedCode, staffId, visitId, draftScreen])

  // Drop any draft item whose id is already saved in db.bill_items (Point 8)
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
      if (!staffId || !visitId) return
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
    [
      normalizedCode,
      staffId,
      visitId,
      draftScreen,
      pendingVisit,
      detail?.visit,
    ],
  )

  const flushAndCancelPendingDraftWrites = useCallback(async () => {
    draftGenRef.current += 1
    await draftWriteQueueRef.current
  }, [])

  const visit = detail?.visit ?? null
  const isAdmitted = Boolean(visit?.admitted_at && !visit?.discharged_at)
  const isDischarged = Boolean(visit?.discharged_at)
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
    // dayTick triggers automatic refresh at hospital midnight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmitted, visit?.admitted_at, bedData, roomRule, timeZone, dayTick])
  const dischargedRoomCharges = useMemo(() => {
    if (
      !isDischarged ||
      !visit?.admitted_at ||
      !visit?.discharged_at ||
      !bedData
    ) {
      return null
    }
    return computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: visit.discharged_at,
      rule: roomRule,
      timeZone,
      bedStays: bedData.stays.map((s) => ({
        ...s,
        room_name: bedData.roomNames.get(s.room_service_id) ?? '',
      })),
    })
  }, [
    isDischarged,
    visit?.admitted_at,
    visit?.discharged_at,
    bedData,
    roomRule,
    timeZone,
  ])
  const formatSavedRoomItemName = useCallback(
    (
      item: BillItemRecord,
      lines: readonly {
        room_service_id: string
        bed_label: string
        room_name: string
        unit_name: string
        quantity: number
        started_at: string
        ended_at: string | null
      }[],
    ): string => {
      if (item.kind !== 'room' || lines.length === 0) return item.name
      const match =
        lines.find(
          (l) =>
            l.room_service_id === item.service_id &&
            l.quantity === item.quantity &&
            [l.room_name, l.bed_label].filter(Boolean).join(', ') === item.name,
        ) ??
        lines.find(
          (l) =>
            l.room_service_id === item.service_id &&
            l.quantity === item.quantity,
        ) ??
        lines.find((l) => l.room_service_id === item.service_id)
      if (!match) return item.name
      const unitLabel =
        match.unit_name === 'night'
          ? t('cashier:bill.nights', { count: item.quantity })
          : t('cashier:bill.days', { count: item.quantity })
      const startStr = formatDate(match.started_at, lang, timeZone)
      const endStr = formatDate(
        match.ended_at ?? item.given_at ?? new Date().toISOString(),
        lang,
        timeZone,
      )
      return `${item.name} — ${unitLabel} (${t('cashier:paper.dateRange', { start: startStr, end: endStr })})`
    },
    [t, lang, timeZone],
  )
  const pendingPatientInfo = usePendingBillPatientInfo(
    normalizedCode,
    clinicId,
    !visit ? pendingVisit?.patient_id : null,
  )

  const effectivePendingVisit = !visit ? pendingVisit : null
  const isWalkIn = Boolean(
    visit?.is_walk_in ?? effectivePendingVisit?.is_walk_in,
  )
  const isEmergency = Boolean(
    visit?.is_emergency ?? effectivePendingVisit?.is_emergency,
  )
  const allowUnpriced = isEmergency || Boolean(visit?.admitted_at)

  const isOlderOrDischargedVisit = useMemo(() => {
    if (!visit) return false
    if (visit.discharged_at) return true
    const openedParts = datePartsInTimeZone(new Date(visit.opened_at), timeZone)
    const todayParts = datePartsInTimeZone(new Date(), timeZone)
    return (
      openedParts.year !== todayParts.year ||
      openedParts.month !== todayParts.month ||
      openedParts.day !== todayParts.day
    )
  }, [visit, timeZone])

  const defaultGivenParts = useMemo(
    () =>
      isOlderOrDischargedVisit && timeZone
        ? dateTimeInputPartsInTimeZone(new Date(), timeZone)
        : { date: '', time: '' },
    [isOlderOrDischargedVisit, timeZone],
  )
  const givenDate = givenDateOverride ?? defaultGivenParts.date
  const givenTime = givenTimeOverride ?? defaultGivenParts.time

  const { options: catalogOptions, resolvedQuery: catalogResolvedQuery } =
    useCatalogSearchForBill(normalizedCode, clinicId, searchQuery, {
      onlyProducts: isWalkIn,
      limit: 24,
    })

  const addOptionToDraft = useCallback(
    (opt: CatalogBillItemOption, opts?: { skipStockWarn?: boolean }) => {
      if (!visit && !effectivePendingVisit) return
      if (opt.price === null && !allowUnpriced) {
        appFeedback.showToast({
          message: t('cashier:bill.cannotAddUnpriced'),
        })
        return
      }
      if (
        opt.kind === 'product' &&
        (opt.pharmacyStockSmallest ?? 0) <= 0 &&
        !opts?.skipStockWarn
      ) {
        setOutOfStockOption(opt)
        return
      }
      if (isEmergency && opt.kind === 'product') {
        setEmergencyDrugWarning(opt.displayLabel)
      }

      const userEditedGivenAt =
        givenDateOverride !== null || givenTimeOverride !== null
      const givenAtIso =
        isOlderOrDischargedVisit && userEditedGivenAt && givenDate && givenTime
          ? localHospitalDateTimeToIso(givenDate, givenTime, timeZone)
          : null

      setDraftItems((prev) => {
        const existingIdx = prev.findIndex(
          (item) =>
            item.kind === opt.kind &&
            item.service_id === opt.serviceId &&
            item.product_id === opt.productId &&
            item.unit_name === opt.unitName &&
            item.unit_size === opt.unitSize &&
            item.given_at === givenAtIso,
        )
        let next: DraftBillItem[]
        if (existingIdx >= 0) {
          next = prev.map((item, idx) =>
            idx === existingIdx
              ? { ...item, quantity: item.quantity + 1 }
              : item,
          )
        } else {
          next = [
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
              given_at: givenAtIso,
            },
          ]
        }
        persistDraft(next, buyerName)
        return next
      })
    },
    [
      visit,
      effectivePendingVisit,
      allowUnpriced,
      isEmergency,
      isOlderOrDischargedVisit,
      givenDateOverride,
      givenTimeOverride,
      givenDate,
      givenTime,
      timeZone,
      persistDraft,
      buyerName,
      t,
    ],
  )

  useEffect(() => {
    if (!clinicId || (!visit && !effectivePendingVisit)) return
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
          const existing = draftItems.find(
            (i) =>
              i.kind === 'product' &&
              i.product_id === opt.productId &&
              i.unit_name === opt.unitName &&
              i.unit_size === opt.unitSize,
          )
          addOptionToDraft(opt, { skipStockWarn: true })
          appFeedback.showScan({
            kind: 'ok',
            title: existing
              ? t('cashier:scan.quantityRaised', {
                  name: opt.displayLabel,
                  qty: existing.quantity + 1,
                })
              : t('cashier:scan.addedProduct', { name: opt.displayLabel }),
          })
        })
      },
    })
  }, [
    normalizedCode,
    clinicId,
    visit,
    effectivePendingVisit,
    draftItems,
    addOptionToDraft,
    t,
  ])

  const searchResults = useMemo<SearchBoxResult[]>(
    () =>
      catalogOptions.map((opt) => {
        const unpricedBlocked = opt.price === null && !allowUnpriced
        const stockText =
          opt.kind === 'product'
            ? (opt.pharmacyStockSmallest ?? 0) > 0
              ? t('cashier:bill.stockCount', {
                  count: opt.pharmacyStockSmallest,
                  unit: opt.smallestUnitName,
                })
              : t('cashier:bill.noStock')
            : opt.category
        return {
          id: opt.key,
          name: opt.displayLabel,
          meta: stockText,
          trailing:
            opt.price === null
              ? t('cashier:status.price_needed')
              : formatMoney(opt.price, currency, lang),
          disabled: unpricedBlocked,
        }
      }),
    [catalogOptions, allowUnpriced, t, currency, lang],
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
        amount: it.unit_price === null ? null : it.unit_price * it.quantity,
        given_at: it.given_at,
      })),
    [draftItems],
  )

  const currentPendingVisitPayload = useCallback(():
    PendingVisitMeta | undefined => {
    if (visit || !effectivePendingVisit) return undefined
    return {
      ...effectivePendingVisit,
      buyer_name: effectivePendingVisit.is_walk_in
        ? buyerName.trim() || null
        : null,
    }
  }, [visit, effectivePendingVisit, buyerName])

  const saveDraftItemsOnly = useCallback(async () => {
    if (
      !clinicId ||
      (!visit && !effectivePendingVisit) ||
      draftItems.length === 0
    )
      return
    await flushAndCancelPendingDraftWrites()
    const payloadItems = toSerializedDraftItems()
    await addBillItemsOp({
      hospitalCode: normalizedCode,
      clinicId,
      staffId,
      deviceId: outletCtx?.activeDeviceId,
      visitId,
      items: payloadItems,
      clearDraftScreen: draftScreen,
      pendingVisit: currentPendingVisitPayload(),
    })
    setDraftItems([])
  }, [
    clinicId,
    visit,
    effectivePendingVisit,
    draftItems.length,
    flushAndCancelPendingDraftWrites,
    toSerializedDraftItems,
    normalizedCode,
    staffId,
    outletCtx?.activeDeviceId,
    visitId,
    draftScreen,
    currentPendingVisitPayload,
  ])

  const triggerPrintFromDb = useCallback(
    async (
      kind: 'bill' | 'payment',
      options?: { payment?: PaymentRecord; isCopy?: boolean },
    ) => {
      const snap = await readBillSnapshotForPrint(normalizedCode, visitId)
      if (!snap) return
      if (kind === 'payment' && options?.payment) {
        setPrintJob({
          kind: 'payment',
          payment: options.payment,
          snapshot: snap,
          isCopy: Boolean(options.isCopy),
          key: Date.now(),
        })
      } else {
        setPrintJob({
          kind: 'bill',
          snapshot: snap,
          key: Date.now(),
        })
      }
    },
    [normalizedCode, visitId],
  )

  const draftTotal = useMemo(() => {
    let sum = 0
    for (const item of draftItems) {
      if (item.unit_price !== null) sum += item.unit_price * item.quantity
    }
    return sum
  }, [draftItems])

  const savedTotal = detail?.totals?.total ?? 0
  const roomSoFarTotal = liveRoomCharges?.totalAmount ?? 0
  const paidTotal = detail?.totals?.paid ?? 0
  const {
    total: liveTotal,
    balance: liveBalance,
    status: liveStatus,
  } = computeBillTotalsWithRoom({
    savedTotal,
    paid: paidTotal,
    draftTotal,
    roomSoFarTotal,
  })
  const hasUnpricedBillRow = useMemo(
    () =>
      draftItems.some((it) => it.unit_price === null) ||
      (detail?.billItems.some(
        (it) =>
          it.cancelled_at === null &&
          !it.takes_back_item_id &&
          it.unit_price === null,
      ) ??
        false),
    [draftItems, detail?.billItems],
  )
  const effectiveBillStatus =
    liveStatus === 'paid' && hasUnpricedBillRow ? 'price_needed' : liveStatus

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'F4' &&
        canTakePayment &&
        !takePayOpen &&
        (liveBalance > 0 || isAdmitted) &&
        (visit || effectivePendingVisit)
      ) {
        e.preventDefault()
        setTakePayOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    canTakePayment,
    takePayOpen,
    liveBalance,
    isAdmitted,
    visit,
    effectivePendingVisit,
  ])

  const removeDraftItem = useCallback(
    (item: DraftBillItem) => {
      setDraftItems((prev) => {
        const next = prev.filter((x) => x.id !== item.id)
        persistDraft(next, buyerName)
        return next
      })
      appFeedback.showToast({
        message: t('cashier:bill.undoRemoved', { name: item.name }),
        undoLabel: t('cashier:bill.undo'),
        onUndo: () => {
          setDraftItems((prev) => {
            const next = [...prev, item]
            persistDraft(next, buyerName)
            return next
          })
        },
      })
    },
    [persistDraft, buyerName, t],
  )

  const tableRows = useMemo<BillTableRow[]>(() => {
    const itemsList = detail?.billItems ?? []
    const dispList = detail?.dispenses ?? []
    const takenOffByItem = new Map<string, number>()
    const hasReturnLineIds = new Set<string>()
    for (const it of itemsList) {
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
    for (const d of dispList) {
      const cur = dispByItem.get(d.bill_item_id) ?? { disp: 0, ret: 0 }
      if (d.kind === 'dispense') cur.disp += d.quantity
      else cur.ret += d.quantity
      dispByItem.set(d.bill_item_id, cur)
    }

    const savedRows: BillTableRow[] = itemsList.map((it: BillItemRecord) => {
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
        name:
          it.kind === 'room'
            ? formatSavedRoomItemName(it, dischargedRoomCharges?.lines ?? [])
            : it.name,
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
    const unsavedRows: BillTableRow[] = draftItems.map((it) => ({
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
      amount: it.unit_price === null ? null : it.unit_price * it.quantity,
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
    const visibleSavedRows =
      isAdmitted || isDischarged
        ? admittedViewMode === 'item'
          ? savedRows.filter((r) => !r.cancelledAt)
          : savedRows
        : savedRows
    const roomRows: BillTableRow[] = (liveRoomCharges?.lines ?? []).map(
      (line) => {
        const unitLabel =
          line.unit_name === 'night'
            ? t('cashier:bill.nights', { count: line.quantity })
            : t('cashier:bill.days', { count: line.quantity })
        const startStr = formatDate(line.started_at, lang, timeZone)
        const endStr = formatDate(
          line.ended_at ?? new Date().toISOString(),
          lang,
          timeZone,
        )
        const roomLabel = [line.room_name, line.bed_label]
          .filter(Boolean)
          .join(', ')
        return {
          id: `room-live-${line.bed_stay_id}`,
          isDraft: false,
          kind: 'room',
          name: `${roomLabel} — ${unitLabel} (${t('cashier:paper.dateRange', { start: startStr, end: endStr })})`,
          unitName: line.unit_name,
          unitSize: 1,
          quantity: line.quantity,
          unitPrice: line.unit_price,
          amount: line.amount,
          givenAt: null,
          createdAt: line.started_at,
          cancelledAt: null,
          cancelReason: null,
          takesBackItemId: null,
          hasReturnLine: false,
          netDispensedSmallest: 0,
          returnedNotTakenOffUnits: 0,
          isPending: false,
          isRejected: false,
        }
      },
    )
    return [...visibleSavedRows, ...unsavedRows, ...roomRows]
  }, [
    detail,
    draftItems,
    isAdmitted,
    isDischarged,
    admittedViewMode,
    liveRoomCharges,
    dischargedRoomCharges,
    formatSavedRoomItemName,
    t,
    lang,
    timeZone,
  ])

  const existingDrugNames = useMemo(() => {
    const names = new Set<string>()
    for (const r of tableRows) {
      if (r.kind === 'product' && !r.cancelledAt) names.add(r.name)
    }
    return Array.from(names)
  }, [tableRows])

  const itemColumns = useMemo<readonly DataTableColumn<BillTableRow>[]>(
    () => [
      {
        key: 'item',
        header: t('cashier:columns.item'),
        render: (row) => (
          <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                {row.name}
                {!(
                  row.isDraft &&
                  row.kind === 'product' &&
                  row.units &&
                  row.units.length > 1
                ) &&
                row.unitSize > 1 &&
                !/\d/.test(row.unitName)
                  ? ` (${row.unitName} ${row.unitSize})`
                  : !(
                        row.isDraft &&
                        row.kind === 'product' &&
                        row.units &&
                        row.units.length > 1
                      ) && row.unitSize > 1
                    ? ` (${row.unitName})`
                    : ''}
              </span>
              {row.isDraft &&
              row.kind === 'product' &&
              row.units &&
              row.units.length > 1 ? (
                <Select
                  value={
                    row.unitId ??
                    row.units.find(
                      (u) => u.name === row.unitName && u.size === row.unitSize,
                    )?.id ??
                    row.units[0].id
                  }
                  onValueChange={(nextUnitId) => {
                    const unit = row.units?.find((u) => u.id === nextUnitId)
                    if (!unit) return
                    setDraftItems((prev) => {
                      const next = prev.map((it) =>
                        it.id === row.id
                          ? {
                              ...it,
                              unit_id: unit.id,
                              unit_name: unit.name,
                              unit_size: unit.size,
                              unit_price: resolveUnitSellingPrice(
                                it.units ?? [],
                                unit.id,
                              ).price,
                            }
                          : it,
                      )
                      persistDraft(next, buyerName)
                      return next
                    })
                  }}
                >
                  <SelectTrigger size="sm" aria-label={`${row.name} unit`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {row.units.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.size > 1 &&
                        !new RegExp(`\\b${u.size}\\b`).test(u.name)
                          ? `${u.name} (${u.size})`
                          : u.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              {row.isDraft ? (
                <Status tone="info" label={t('cashier:bill.unsavedBadge')} />
              ) : null}
              {row.cancelledAt ? (
                <Status tone="info" label={t('cashier:status.cancelled')} />
              ) : null}
              {(() => {
                if (
                  row.kind === 'room' ||
                  row.takesBackItemId ||
                  !row.givenAt
                ) {
                  return null
                }
                const givenDay = todayIsoDateInTimeZone(
                  new Date(row.givenAt),
                  timeZone,
                )
                const createdDay = todayIsoDateInTimeZone(
                  row.createdAt ? new Date(row.createdAt) : new Date(),
                  timeZone,
                )
                return givenDay < createdDay ? (
                  <Status tone="info" label={t('cashier:status.late')} />
                ) : null
              })()}
              {row.returnedNotTakenOffUnits > 0 ? (
                <Status
                  tone="info"
                  label={t('cashier:returns.badge', {
                    count: row.returnedNotTakenOffUnits,
                  })}
                />
              ) : null}
              {row.isRejected ? (
                <Status tone="bad" label={t('cashier:status.not_saved')} />
              ) : row.isPending ? (
                <Status tone="warn" label={t('cashier:status.waiting')} />
              ) : null}
            </div>
            {row.takesBackItemId && row.givenAt ? (
              <HelpText>
                {t('cashier:returns.lineDate', {
                  date: formatDateTime(row.givenAt, lang, timeZone),
                })}
              </HelpText>
            ) : null}
            {!row.isDraft && detail?.dispensedBatchesByItemId?.[row.id] ? (
              <HelpText>{detail.dispensedBatchesByItemId[row.id]}</HelpText>
            ) : null}
          </div>
        ),
      },
      {
        key: 'qty',
        header: t('cashier:columns.qty'),
        align: 'center',
        render: (row) =>
          row.isDraft ? (
            <div className="flex flex-col items-center gap-0.5">
              <Quantity
                value={row.quantity}
                editable
                decreaseLabel={t('cashier:bill.decreaseQty')}
                increaseLabel={t('cashier:bill.increaseQty')}
                inputLabel={t('cashier:columns.qty')}
                onChange={(nextQty) => {
                  setDraftItems((prev) => {
                    const next = prev.map((it) =>
                      it.id === row.id ? { ...it, quantity: nextQty } : it,
                    )
                    persistDraft(next, buyerName)
                    return next
                  })
                }}
              />
              {row.kind === 'product' ? (
                <HelpText>{row.unitName}</HelpText>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-0.5">
              <Quantity
                value={row.quantity}
                editable={false}
                decreaseLabel=""
                increaseLabel=""
                inputLabel=""
              />
              {row.kind === 'product' ? (
                <HelpText>{row.unitName}</HelpText>
              ) : null}
            </div>
          ),
      },
      {
        key: 'unitPrice',
        header: t('cashier:columns.unitPrice'),
        align: 'right',
        hideOnCompact: true,
        render: (row) =>
          row.unitPrice === null ? (
            <Status tone="warn" label={t('cashier:status.price_needed')} />
          ) : (
            <Money amount={row.unitPrice} currency={currency} locale={lang} />
          ),
      },
      {
        key: 'amount',
        header: t('cashier:columns.amount'),
        align: 'right',
        render: (row) =>
          row.amount === null ? (
            <Status tone="warn" label={t('cashier:status.price_needed')} />
          ) : (
            <Money amount={row.amount} currency={currency} locale={lang} />
          ),
      },
      {
        key: 'actions',
        header: t('cashier:columns.actions'),
        align: 'right',
        render: (row) => {
          if (row.cancelledAt) return null
          if (row.isDraft) {
            const draftItem = draftItems.find((x) => x.id === row.id)
            return draftItem ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeDraftItem(draftItem)}
              >
                {t('common:actions.cancel')}
              </Button>
            ) : null
          }
          return (
            <div className="flex flex-wrap justify-end gap-1">
              {canTakeOffReturn && row.returnedNotTakenOffUnits > 0 ? (
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  disabled={submitting}
                  onClick={() => {
                    const takeQty = row.returnedNotTakenOffUnits
                    const cancelWhole =
                      row.netDispensedSmallest === 0 &&
                      !row.hasReturnLine &&
                      takeQty >= row.quantity
                    void runLocked(async () => {
                      if (cancelWhole) {
                        await cancelBillItemOp({
                          hospitalCode: normalizedCode,
                          clinicId,
                          staffId,
                          deviceId: outletCtx?.activeDeviceId,
                          billItemId: row.id,
                          reason: t('cashier:returns.cancelReason'),
                        })
                      } else {
                        await recordBillTakeOffReturnOp({
                          hospitalCode: normalizedCode,
                          clinicId,
                          staffId,
                          deviceId: outletCtx?.activeDeviceId,
                          payload: {
                            id: crypto.randomUUID(),
                            visit_id: visitId,
                            takes_back_item_id: row.id,
                            quantity: takeQty,
                            given_at: row.givenAt,
                          },
                        })
                      }
                      appFeedback.showToast({
                        message: t('cashier:returns.takenOffToast', {
                          count: takeQty,
                          name: row.name,
                        }),
                      })
                    })
                  }}
                >
                  {t('cashier:returns.takeOffBill')}
                </Button>
              ) : null}
              {row.unitPrice === null && canSetPrice ? (
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={() => {
                    setSetPriceTarget(row)
                    setSetPriceStr('')
                  }}
                >
                  {t('cashier:bill.setPrice')}
                </Button>
              ) : null}
              {canCancelItem &&
              row.kind !== 'room' &&
              !row.takesBackItemId &&
              !row.hasReturnLine &&
              row.netDispensedSmallest === 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCancelTarget(row)
                    setCancelReason('')
                  }}
                >
                  {t('cashier:bill.cancelItem')}
                </Button>
              ) : null}
            </div>
          )
        },
      },
    ],
    [
      t,
      currency,
      lang,
      timeZone,
      draftItems,
      persistDraft,
      buyerName,
      removeDraftItem,
      canSetPrice,
      canCancelItem,
      canTakeOffReturn,
      submitting,
      runLocked,
      normalizedCode,
      clinicId,
      staffId,
      outletCtx?.activeDeviceId,
      visitId,
    ],
  )

  const paymentColumns = useMemo<readonly DataTableColumn<PaymentRecord>[]>(
    () => [
      {
        key: 'receipt',
        header: t('cashier:columns.receipt'),
        render: (row) => {
          const orig = row.corrects_payment_id
            ? detail?.payments.find((p) => p.id === row.corrects_payment_id)
            : null
          return (
            <div className="flex flex-col gap-0.5">
              <span>{row.receipt_number}</span>
              {row.kind === 'refund' && orig ? (
                <HelpText>
                  {t('cashier:bill.refundOf', { receipt: orig.receipt_number })}
                </HelpText>
              ) : row.kind === 'correction' && orig ? (
                <HelpText>
                  {t('cashier:bill.correctionOf', {
                    receipt: orig.receipt_number,
                  })}
                </HelpText>
              ) : null}
              {row.provider || row.payment_request_id ? (
                <div className="flex flex-col gap-0.5">
                  <Status
                    tone="info"
                    label={t('cashier:bill.mobileMoney.confirmedByProvider')}
                  />
                  <HelpText>
                    {t('cashier:bill.mobileMoney.providerRefundByHand')}
                  </HelpText>
                </div>
              ) : null}
            </div>
          )
        },
      },
      {
        key: 'date',
        header: t('cashier:columns.date'),
        render: (row) => formatDateTime(row.taken_at, lang, timeZone),
      },
      {
        key: 'method',
        header: t('cashier:columns.method'),
        render: (row) => paymentMethodLabel(t, row.method),
      },
      {
        key: 'amount',
        header: t('cashier:columns.amount'),
        align: 'right',
        render: (row) => (
          <Money amount={row.amount} currency={currency} locale={lang} />
        ),
      },
      {
        key: 'by',
        header: t('cashier:columns.by'),
        hideOnCompact: true,
        render: (row) => detail?.staffNames[row.created_by] ?? '—',
      },
      {
        key: 'actions',
        header: t('cashier:columns.actions'),
        align: 'right',
        render: (row) => {
          const elig = computePaymentRefundEligibility(
            row,
            detail?.payments ?? [],
          )
          return (
            <div className="flex flex-wrap justify-end gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  void triggerPrintFromDb('payment', {
                    payment: row,
                    isCopy: true,
                  })
                }}
              >
                {t('cashier:bill.print')}
              </Button>
              {canTakePayment && elig.canRefund ? (
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={() => setRefundTarget(row)}
                >
                  {t('cashier:bill.refund')}
                </Button>
              ) : null}
              {canTakePayment && elig.canCorrect ? (
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={() => setCorrectTarget(row)}
                >
                  {t('cashier:bill.correct')}
                </Button>
              ) : null}
            </div>
          )
        },
      },
    ],
    [t, detail, lang, timeZone, currency, canTakePayment, triggerPrintFromDb],
  )

  if (loading || !clinic) {
    return <LoadingRows rows={6} />
  }

  if (!visit && !effectivePendingVisit) {
    return (
      <WorkPage
        title={t('cashier:bill.billNotFoundTitle')}
        panel={
          <SidePanel
            title={t('cashier:title')}
            actions={
              <Button
                type="button"
                variant="main"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'cashier'))
                }
              >
                {t('cashier:bill.backToCashier')}
              </Button>
            }
          />
        }
      >
        <EmptyState
          title={t('cashier:bill.billNotFoundTitle')}
          body={t('cashier:bill.billNotFoundBody')}
        />
      </WorkPage>
    )
  }

  const activePatient = visit
    ? (detail?.patient ?? null)
    : (pendingPatientInfo?.patient ?? null)
  const patientLabel = isWalkIn
    ? buyerName.trim() || visit?.buyer_name || t('cashier:status.walk_in')
    : activePatient?.is_unknown_patient
      ? t('cashier:newPatient.unknownPatient')
      : (activePatient?.full_name ??
        visit?.visit_number ??
        t('cashier:bill.title', { number: '' }))

  const activeOlderDebtTotal = visit
    ? (detail?.olderDebtTotal ?? 0)
    : (pendingPatientInfo?.olderDebtTotal ?? 0)
  const activeOlderDebtVisitCount = visit
    ? (detail?.olderDebtVisitCount ?? 1)
    : (pendingPatientInfo?.olderDebtVisitCount ?? 1)
  const activeOldestDebtVisitId = visit
    ? detail?.oldestDebtVisitId
    : pendingPatientInfo?.oldestDebtVisitId

  const canAttachPatient = Boolean(
    canEditBill && visit && (isWalkIn || detail?.patient?.is_unknown_patient),
  )
  const facts: SidePanelFact[] = [
    {
      label: t('cashier:columns.total'),
      value: (
        <Money
          amount={liveTotal}
          currency={currency}
          locale={lang}
          showCurrency
        />
      ),
    },
    {
      label: t('cashier:columns.paid'),
      value: (
        <Money
          amount={paidTotal}
          currency={currency}
          locale={lang}
          showCurrency
        />
      ),
    },
  ]

  const noticesList: React.ReactNode[] = []
  if (liveBalance < 0 && !isAdmitted) {
    noticesList.push(
      <Notice
        key="credit"
        tone="info"
        title={t('cashier:bill.toGiveBack')}
        body={t('cashier:bill.giveBackHint')}
      />,
    )
  }
  if (isEmergency && emergencyDrugWarning) {
    noticesList.push(
      <Notice
        key="emerg-drug"
        tone="warn"
        title={t('cashier:bill.emergencyPharmacyNotice')}
        body={
          existingDrugNames.length > 0
            ? t('cashier:bill.emergencyExistingDrugs', {
                list: existingDrugNames.join(', '),
              })
            : undefined
        }
      />,
    )
  }
  const missingPriceCount =
    (detail?.totals?.missing_prices ?? 0) +
    draftItems.filter((it) => it.unit_price === null).length
  if (missingPriceCount > 0) {
    noticesList.push(
      <Notice
        key="missing-price"
        tone="warn"
        title={t('cashier:bill.missingPriceNotice', {
          count: missingPriceCount,
        })}
        body={t('cashier:bill.missingPriceAdminHint')}
      />,
    )
  }

  const hasAnyBillItems =
    (detail?.billItems ?? []).some((i) => !i.cancelled_at) ||
    draftItems.length > 0

  return (
    <>
      <WorkPage
        title={isWalkIn ? t('cashier:bill.walkInTitle') : patientLabel}
        subtitle={
          <div className="flex flex-wrap items-center gap-2">
            {visit ? <span>{visit.visit_number}</span> : null}
            {activePatient?.patient_number ? (
              <span>{activePatient.patient_number}</span>
            ) : null}
            {activePatient && !activePatient.is_unknown_patient
              ? (() => {
                  const age = ageFromBirthDate(
                    activePatient.birth_date,
                    new Date(),
                    timeZone,
                  )
                  const sexLabel =
                    activePatient.sex === 'female'
                      ? t('cashier:bill.sexFemale')
                      : activePatient.sex === 'male'
                        ? t('cashier:bill.sexMale')
                        : null
                  const ageLabel = age
                    ? age.unit === 'years'
                      ? `${age.value} ${t('cashier:bill.yearsShort')}`
                      : `${age.value} ${t('cashier:bill.monthsShort')}`
                    : null
                  const txt = [sexLabel, ageLabel].filter(Boolean).join(', ')
                  return txt ? <span>{txt}</span> : null
                })()
              : null}
            {isEmergency ? (
              <Status tone="bad" label={t('cashier:status.emergency')} />
            ) : null}
            {isWalkIn ? (
              <Status tone="info" label={t('cashier:status.walk_in')} />
            ) : null}
            {isAdmitted && activeBedStay ? (
              <Status
                tone="info"
                label={[
                  t('cashier:admission.admitted'),
                  bedData?.roomNames.get(activeBedStay.room_service_id) ?? '',
                  activeBedStay.bed_label,
                ]
                  .filter(Boolean)
                  .join(', ')}
              />
            ) : null}
            {isDischarged && visit?.discharged_at ? (
              <Status
                tone="info"
                label={t('cashier:admission.discharged', {
                  date: formatDate(visit.discharged_at, lang, timeZone),
                })}
              />
            ) : null}
          </div>
        }
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            {canAdmit &&
            !isWalkIn &&
            !isAdmitted &&
            !isDischarged &&
            (visit || draftItems.length > 0) ? (
              <Button
                type="button"
                variant="other"
                disabled={submitting}
                onClick={() => {
                  void runLocked(async () => {
                    await saveDraftItemsOnly()
                    navigate(
                      hospitalPath(
                        normalizedCode,
                        `cashier/bill/${visitId}/admit`,
                      ),
                    )
                  })
                }}
              >
                {t('cashier:admission.admit')}
              </Button>
            ) : null}
            {canAttachPatient ? (
              <Button
                type="button"
                variant="other"
                onClick={() => setWhoIsOpen(true)}
              >
                {t('cashier:bill.addPatientDetails')}
              </Button>
            ) : null}
          </div>
        }
        notice={
          noticesList.length > 0 ? (
            <div className="flex flex-col gap-2">{noticesList}</div>
          ) : undefined
        }
        controls={
          canEditBill ? (
            <div className="flex flex-col gap-3">
              {isWalkIn ? (
                <Field
                  label={t('cashier:bill.buyerNameLabel')}
                  placeholder={t('cashier:bill.buyerNamePlaceholder')}
                  maxLength={160}
                  value={buyerName}
                  onChange={(val) => {
                    setBuyerName(val)
                    persistDraft(draftItems, val)
                  }}
                />
              ) : null}
              {isOlderOrDischargedVisit ? (
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label={t('cashier:bill.givenAtDateLabel')}
                    type="date"
                    value={givenDate}
                    onChange={setGivenDateOverride}
                  />
                  <Field
                    label={t('cashier:bill.givenAtTimeLabel')}
                    type="time"
                    value={givenTime}
                    onChange={setGivenTimeOverride}
                  />
                </div>
              ) : null}
              <SearchBox
                label={t('cashier:bill.searchItemsLabel')}
                visibleLabel
                placeholder={
                  isWalkIn
                    ? t('cashier:bill.searchProductsOnlyPlaceholder')
                    : t('cashier:bill.searchItemsPlaceholder')
                }
                value={searchQuery}
                onChange={setSearchQuery}
                results={searchResults}
                resultsQuery={catalogResolvedQuery}
                onSelect={(selected) => {
                  const opt = catalogOptions.find((o) => o.key === selected.id)
                  if (opt) addOptionToDraft(opt)
                }}
                emptyText={t('cashier:bill.noItemsMatch', {
                  query: searchQuery,
                })}
                autoFocus
              />
            </div>
          ) : undefined
        }
        panel={
          <SidePanel
            title={
              visit
                ? t('cashier:bill.title', { number: visit.visit_number })
                : t('cashier:newBill')
            }
            status={
              hasAnyBillItems || paidTotal > 0
                ? visit && isUnpaidWalkIn(visit, paidTotal)
                  ? {
                      tone: 'warn',
                      label: t('cashier:status.waitingForPayment'),
                    }
                  : effectivePendingVisit?.is_walk_in &&
                      paidTotal === 0 &&
                      liveBalance > 0
                    ? {
                        tone: 'warn',
                        label: t('cashier:status.waitingForPayment'),
                      }
                    : {
                        tone:
                          effectiveBillStatus === 'price_needed'
                            ? 'warn'
                            : billStatusTone(liveStatus),
                        label: t(`cashier:status.${effectiveBillStatus}`),
                      }
                : {
                    tone: 'info',
                    label: t('cashier:status.no_items'),
                  }
            }
            facts={facts}
            amountLabel={
              liveBalance < 0
                ? isAdmitted
                  ? t('patients:admission.leftFromDeposit')
                  : t('cashier:bill.toGiveBack')
                : t('cashier:columns.balance')
            }
            amountValue={
              <Money
                amount={Math.abs(liveBalance)}
                currency={currency}
                locale={lang}
                showCurrency
                size="balance"
              />
            }
            olderDebt={
              activeOlderDebtTotal > 0
                ? `${t('cashier:bill.olderDebtNotice', {
                    count: activeOlderDebtVisitCount,
                  })}: ${formatMoney(activeOlderDebtTotal, currency, lang, true)}`
                : undefined
            }
            warnings={
              activeOldestDebtVisitId ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() =>
                    navigate(
                      hospitalPath(
                        normalizedCode,
                        `cashier/bill/${activeOldestDebtVisitId}`,
                      ),
                    )
                  }
                >
                  {t('cashier:bill.openThatBill')}
                </Button>
              ) : undefined
            }
            actions={
              <div className="flex flex-col gap-2">
                {canTakePayment && (liveBalance > 0 || isAdmitted) ? (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    shortcut="F4"
                    disabled={submitting}
                    onClick={() => setTakePayOpen(true)}
                  >
                    {t('cashier:bill.takePayment')}
                  </Button>
                ) : null}
                {(
                  isWalkIn
                    ? Boolean(visit && paidTotal > 0 && liveBalance <= 0)
                    : Boolean(visit || draftItems.length > 0)
                ) ? (
                  <Button
                    type="button"
                    variant="other"
                    disabled={submitting}
                    onClick={() => {
                      void runLocked(async () => {
                        await saveDraftItemsOnly()
                        await triggerPrintFromDb('bill')
                      })
                    }}
                  >
                    {t('cashier:bill.printBill')}
                  </Button>
                ) : null}
                {canAdmit && isAdmitted && activeBedStay ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="other"
                      disabled={submitting}
                      onClick={() => setChangeBedOpen(true)}
                    >
                      {t('cashier:admission.changeBed')}
                    </Button>
                    <Button
                      type="button"
                      variant="other"
                      disabled={submitting}
                      onClick={() => {
                        void runLocked(async () => {
                          await saveDraftItemsOnly()
                          navigate(
                            hospitalPath(
                              normalizedCode,
                              `cashier/bill/${visitId}/discharge`,
                            ),
                          )
                        })
                      }}
                    >
                      {t('cashier:admission.discharge')}
                    </Button>
                  </div>
                ) : null}
                {!isWalkIn ? (
                  <Button
                    type="button"
                    variant="other"
                    disabled={submitting}
                    onClick={() => {
                      void runLocked(async () => {
                        await saveDraftItemsOnly()
                        navigate(hospitalPath(normalizedCode, 'cashier'))
                      })
                    }}
                  >
                    {liveBalance > 0 || missingPriceCount > 0
                      ? t('cashier:bill.payLater')
                      : t('cashier:bill.done')}
                  </Button>
                ) : null}
              </div>
            }
          >
            {draftItems.length > 0 ? (
              <HelpText>{t('cashier:bill.draftSavedNote')}</HelpText>
            ) : null}
          </SidePanel>
        }
      >
        <div className="flex flex-col gap-4">
          <SectionCard>
            {isAdmitted || isDischarged ? (
              <div className="mb-3 flex items-center justify-between gap-2">
                <Choice
                  ariaLabel={t('cashier:admission.viewMode')}
                  value={admittedViewMode}
                  onChange={(v) => setAdmittedViewMode(v as 'item' | 'day')}
                  options={[
                    { value: 'item', label: t('cashier:admission.byItem') },
                    { value: 'day', label: t('cashier:admission.dayByDay') },
                  ]}
                />
                {canAdmit && isDischarged ? (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => {
                      setUndoReason('')
                      setUndoDischargeOpen(true)
                    }}
                  >
                    {t('cashier:admission.undoDischarge')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {(isAdmitted || isDischarged) &&
            admittedViewMode === 'day' &&
            tableRows.length > 0 ? (
              <div className="flex flex-col gap-4">
                {(() => {
                  const groups = new Map<string, BillTableRow[]>()
                  for (const row of tableRows) {
                    const iso =
                      row.givenAt ??
                      row.createdAt ??
                      visit?.opened_at ??
                      new Date().toISOString()
                    const dayKey = todayIsoDateInTimeZone(
                      new Date(iso),
                      timeZone,
                    )
                    const list = groups.get(dayKey) ?? []
                    list.push(row)
                    groups.set(dayKey, list)
                  }
                  const ordered = Array.from(groups.entries()).sort((a, b) =>
                    b[0].localeCompare(a[0]),
                  )
                  const dayColumns: readonly DataTableColumn<BillTableRow>[] = [
                    {
                      key: 'time',
                      header: t('cashier:columns.date'),
                      render: (r) => {
                        const iso = r.givenAt ?? r.createdAt
                        return (
                          <HelpText>
                            {iso ? formatTime(iso, lang, timeZone) : '—'}
                          </HelpText>
                        )
                      },
                    },
                    ...itemColumns,
                  ]
                  return ordered.map(([dayKey, dayRows]) => (
                    <div key={dayKey} className="flex flex-col gap-2">
                      <BodyText weight="bold">
                        {formatDate(`${dayKey}T12:00:00Z`, lang, timeZone)}
                      </BodyText>
                      <DataTable columns={dayColumns} rows={dayRows} />
                    </div>
                  ))
                })()}
              </div>
            ) : (
              <DataTable
                columns={itemColumns}
                rows={tableRows}
                empty={<HelpText>{t('cashier:bill.noItems')}</HelpText>}
              />
            )}
          </SectionCard>

          <div ref={requestSectionRef}>
            {latestRequest
              ? (() => {
                  const isWaiting = latestRequest.state === 'waiting'
                  const isStopped = stoppedWaitingIds.includes(latestRequest.id)
                  const ageMs = Date.now() - Date.parse(latestRequest.asked_at)
                  const under5m = isWaiting && ageMs < 5 * 60 * 1000
                  const fmtReqAmt = formatMoney(
                    latestRequest.amount,
                    currency,
                    lang,
                    true,
                  )
                  const methodName = paymentMethodLabel(t, latestRequest.method)
                  if (isWaiting && isStopped) {
                    return (
                      <Notice
                        tone="info"
                        title={t('cashier:bill.mobileMoney.stoppedWaiting')}
                        action={
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              loading={checkingReq}
                              onClick={() =>
                                void handleCheckRequestNow(latestRequest.id)
                              }
                            >
                              {t('cashier:bill.mobileMoney.checkAgain')}
                            </Button>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() => setTakePayOpen(true)}
                            >
                              {t('cashier:bill.mobileMoney.payAnotherWay')}
                            </Button>
                          </div>
                        }
                      />
                    )
                  }
                  if (isWaiting) {
                    return (
                      <Notice
                        tone="info"
                        title={t('cashier:bill.mobileMoney.waitingTitle', {
                          amount: fmtReqAmt,
                        })}
                        body={`${t('cashier:bill.mobileMoney.waitingBody')} (${methodName} · ${latestRequest.phone_masked})${under5m ? ` ${t('cashier:bill.mobileMoney.wait5mHint')}` : ''}`}
                        action={
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              loading={checkingReq}
                              onClick={() =>
                                void handleCheckRequestNow(latestRequest.id)
                              }
                            >
                              {t('cashier:bill.mobileMoney.checkAgain')}
                            </Button>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() =>
                                void handleStopWaiting(latestRequest.id)
                              }
                            >
                              {t('cashier:bill.mobileMoney.stopWaiting')}
                            </Button>
                          </div>
                        }
                      />
                    )
                  }
                  if (latestRequest.state === 'paid') {
                    return (
                      <Notice
                        tone="ok"
                        title={t('cashier:bill.mobileMoney.answerPaid', {
                          amount: fmtReqAmt,
                          method: methodName,
                        })}
                      />
                    )
                  }
                  const reasonText =
                    latestRequest.state === 'refused'
                      ? t('cashier:bill.mobileMoney.answerRefused')
                      : latestRequest.reason === 'not_enough_money'
                        ? t('cashier:bill.mobileMoney.answerNotEnough')
                        : latestRequest.reason === 'no_account'
                          ? t('cashier:bill.mobileMoney.answerNoAccount')
                          : latestRequest.state === 'no_answer'
                            ? t('cashier:bill.mobileMoney.answerNoAnswer')
                            : t('cashier:bill.mobileMoney.answerNotPossible')
                  return (
                    <Notice
                      tone="warn"
                      title={reasonText}
                      action={
                        liveBalance > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="main"
                              size="sm"
                              onClick={() => setTakePayOpen(true)}
                            >
                              {t('cashier:bill.mobileMoney.tryAgain')}
                            </Button>
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() => setTakePayOpen(true)}
                            >
                              {t('cashier:bill.mobileMoney.payAnotherWay')}
                            </Button>
                          </div>
                        ) : undefined
                      }
                    />
                  )
                })()
              : null}
          </div>

          <SectionCard title={t('cashier:bill.paymentsHeading')}>
            <DataTable
              columns={paymentColumns}
              rows={detail?.payments ?? []}
              empty={<HelpText>{t('cashier:bill.noPayments')}</HelpText>}
            />
          </SectionCard>
        </div>
      </WorkPage>

      {takePayOpen ? (
        <TakePaymentDialog
          open={takePayOpen}
          onOpenChange={setTakePayOpen}
          currency={currency}
          timeZone={timeZone}
          clinicMethods={clinicMethods}
          requestMethods={clinic?.payment_request_methods ?? []}
          isOnline={syncSnap.online}
          isSample={Boolean(clinic?.is_sample)}
          patientPhone={detail?.patient?.phone ?? null}
          waitingRequest={waitingRequest}
          onOpenWaitingRequest={() => {
            setTakePayOpen(false)
            requestSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
          }}
          amountDue={liveBalance}
          isWalkIn={isWalkIn}
          isEmergency={isEmergency}
          isAdmitted={isAdmitted}
          onSendMobileRequest={async ({
            method,
            amount,
            phone,
            confirmReplace,
          }) => {
            const friendlyErr = (codeKey: string) =>
              t(`cashier:bill.mobileMoney.errors.${codeKey}`, {
                defaultValue: t(
                  'cashier:bill.mobileMoney.errors.request_failed',
                ),
              })
            const devId = outletCtx?.activeDeviceId ?? ''
            if (!devId)
              return { ok: false, error: friendlyErr('missing_device') }

            if (!visit || draftItems.length > 0) {
              await saveDraftItemsOnly()
            }
            const synced = await waitForVisitOpsSynced(normalizedCode, visitId)
            if (!synced.ok) {
              return { ok: false, error: friendlyErr(synced.error) }
            }

            const res = await startMobileMoneyRequest({
              id: crypto.randomUUID(),
              hospitalCode: normalizedCode,
              staffId,
              deviceId: devId,
              visitId,
              method,
              amount,
              phone,
              confirmReplace,
            })
            if (res.ok) {
              seenWaitingReqIdsRef.current.add(res.request.id)
              waitingToastReqIdRef.current = res.request.id
              setTakePayOpen(false)
              appFeedback.showToast({
                message: t('cashier:bill.mobileMoney.waitingTitle', {
                  amount: formatMoney(amount, currency, lang, true),
                }),
                durationMs: 25_000,
              })
              return { ok: true }
            }
            return { ok: false, error: friendlyErr(res.error) }
          }}
          onSavePayment={async ({ amount, method, reference, takenAtIso }) => {
            await flushAndCancelPendingDraftWrites()
            const payloadItems = toSerializedDraftItems()
            const saved = await saveDraftAndRecordPaymentOp({
              hospitalCode: normalizedCode,
              clinicId,
              staffId,
              deviceId: outletCtx?.activeDeviceId,
              visitId,
              draftItems: payloadItems,
              payment: {
                kind: isAdmitted ? 'deposit' : 'payment',
                method,
                amount,
                reference,
                takenAt: takenAtIso,
              },
              clearDraftScreen: draftScreen,
              pendingVisit: currentPendingVisitPayload(),
            })
            setDraftItems([])
            setTakePayOpen(false)
            setSavedPayment(saved.payment)
            await triggerPrintFromDb('payment', {
              payment: saved.payment,
              isCopy: false,
            })
          }}
        />
      ) : null}

      <PaymentSavedDialog
        open={savedPayment !== null}
        payment={savedPayment}
        currency={currency}
        onPrintAgain={() => {
          if (!savedPayment) return
          void triggerPrintFromDb('payment', {
            payment: savedPayment,
            isCopy: true,
          })
        }}
        onTakeRest={
          liveBalance > 0
            ? () => {
                setSavedPayment(null)
                setTakePayOpen(true)
              }
            : undefined
        }
        onDispenseNow={
          canDispense && (detail?.totals?.drugs_to_give ?? 0) > 0
            ? () => {
                setSavedPayment(null)
                navigate(
                  hospitalPath(normalizedCode, `pharmacy/dispense/${visitId}`),
                )
              }
            : undefined
        }
        onNewBill={() => {
          setSavedPayment(null)
          navigate(`${hospitalPath(normalizedCode, 'patients/new')}?mode=bill`)
        }}
        onBackToCashier={() => {
          setSavedPayment(null)
          navigate(hospitalPath(normalizedCode, 'cashier'))
        }}
        onClose={() => setSavedPayment(null)}
      />

      {refundTarget && visit ? (
        <RefundPaymentDialog
          open={refundTarget !== null}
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
          visitBalance={liveBalance}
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
          open={correctTarget !== null}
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
          getHospitalSyncEngine(normalizedCode).requestSaveSync()
          setWhoIsOpen(false)
        }}
      />

      <Dialog
        open={outOfStockOption !== null}
        onOpenChange={(open) => {
          if (!open) setOutOfStockOption(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('cashier:bill.outOfStockTitle', {
                name: outOfStockOption?.displayLabel ?? '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('cashier:bill.outOfStockBody')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setOutOfStockOption(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                if (outOfStockOption) {
                  addOptionToDraft(outOfStockOption, { skipStockWarn: true })
                }
                setOutOfStockOption(null)
              }}
            >
              {t('cashier:bill.outOfStockContinue')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('cashier:bill.cancelItemTitle', {
                name: cancelTarget?.name ?? '',
              })}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!cancelTarget || !cancelReason.trim()) return
              const id = cancelTarget.id
              const reason = cancelReason.trim()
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
          >
            <Field
              label={t('cashier:bill.cancelItemReasonLabel')}
              placeholder={t('cashier:bill.cancelItemReasonPlaceholder')}
              autoFocus
              maxLength={240}
              value={cancelReason}
              onChange={setCancelReason}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setCancelTarget(null)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={!cancelReason.trim()}
                loading={submitting}
              >
                {t('cashier:bill.cancelItemConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={setPriceTarget !== null}
        onOpenChange={(open) => {
          if (!open) setSetPriceTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('cashier:bill.setPriceTitle', {
                name: setPriceTarget?.name ?? '',
              })}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!setPriceTarget) return
              const num = Number(setPriceStr.replace(/[^\d]/g, ''))
              if (!Number.isFinite(num) || num < 0) return
              const id = setPriceTarget.id
              void runLocked(async () => {
                await setBillItemPriceOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  billItemId: id,
                  unitPrice: num,
                })
                setSetPriceTarget(null)
              })
            }}
          >
            <Field
              label={t('cashier:bill.unitPriceLabel')}
              type="number-formatted"
              autoFocus
              value={setPriceStr}
              onChange={setSetPriceStr}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setSetPriceTarget(null)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="main" loading={submitting}>
                {t('cashier:bill.savePrice')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PrintPortal
        triggerKey={printJob?.key ?? null}
        onAfterPrint={() => setPrintJob(null)}
      >
        {printJob?.kind === 'payment'
          ? (() => {
              const snap = printJob.snapshot
              const pay = printJob.payment
              const snapPatientLabel = snap.visit.is_walk_in
                ? snap.visit.buyer_name?.trim() || t('cashier:status.walk_in')
                : snap.patient?.is_unknown_patient
                  ? t('cashier:newPatient.unknownPatient')
                  : (snap.patient?.full_name ?? snap.visit.visit_number)
              const origPay = pay.corrects_payment_id
                ? snap.payments.find((p) => p.id === pay.corrects_payment_id)
                : null
              const snapIsAdmitted = Boolean(
                snap.visit.admitted_at && !snap.visit.discharged_at,
              )
              const snapRoomItems: PaperBillLine[] = snapIsAdmitted
                ? snap.roomLines.map((line) => {
                    const unitLabel =
                      line.unit_name === 'night'
                        ? t('cashier:bill.nights', { count: line.quantity })
                        : t('cashier:bill.days', { count: line.quantity })
                    const startStr = formatDate(line.started_at, lang, timeZone)
                    const endStr = formatDate(
                      line.ended_at ?? new Date().toISOString(),
                      lang,
                      timeZone,
                    )
                    return {
                      id: `room-so-far:${line.bed_stay_id}`,
                      name: `${[line.room_name, line.bed_label].filter(Boolean).join(', ')} — ${unitLabel} (${t('cashier:paper.dateRange', { start: startStr, end: endStr })})`,
                      unitLabel: line.unit_name,
                      quantity: line.quantity,
                      unitPrice: line.unit_price,
                      amount: line.amount,
                      cancelled: false,
                      isRoom: true,
                    }
                  })
                : []
              const snapItems: PaperBillLine[] = [
                ...snap.billItems
                  .filter((it) => !it.cancelled_at)
                  .map((it) => ({
                    id: it.id,
                    name:
                      it.kind === 'room'
                        ? formatSavedRoomItemName(it, snap.roomLines)
                        : it.name,
                    unitLabel: it.unit_name,
                    unitSize: it.unit_size,
                    quantity: it.quantity,
                    unitPrice: it.unit_price,
                    amount: it.amount,
                    cancelled: Boolean(it.cancelled_at),
                    isRoom: it.kind === 'room',
                    isProduct: it.kind === 'product',
                  })),
                ...snapRoomItems,
              ]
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
              const balanceAtPrint = snap.totals.total - paidUpToNow
              return (
                <ReceiptPaper
                  header={{
                    hospitalName: clinic.name,
                    address: clinic.address,
                    phone: clinic.phone,
                    footer: clinic.receipt_footer,
                    isTestData: clinic.is_sample,
                    isCopy: printJob.isCopy,
                  }}
                  title={
                    pay.kind === 'refund'
                      ? t('cashier:paper.refundTitle')
                      : pay.kind === 'correction'
                        ? t('cashier:paper.correctionTitle')
                        : t('cashier:paper.receiptTitle')
                  }
                  receiptNumber={pay.receipt_number}
                  originalReceiptNumber={origPay?.receipt_number}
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
                    pay.kind === 'refund' ||
                    pay.kind === 'correction' ||
                    printJob.isCopy
                      ? undefined
                      : snapItems
                  }
                  notFinalNote={snapIsAdmitted}
                  total={snap.totals.total}
                  paid={paidUpToNow}
                  balance={balanceAtPrint}
                />
              )
            })()
          : printJob?.kind === 'bill'
            ? (() => {
                const snap = printJob.snapshot
                const snapIsAdmitted = Boolean(
                  snap.visit.admitted_at && !snap.visit.discharged_at,
                )
                const snapPatientLabel = snap.visit.is_walk_in
                  ? snap.visit.buyer_name?.trim() || t('cashier:status.walk_in')
                  : snap.patient?.is_unknown_patient
                    ? t('cashier:newPatient.unknownPatient')
                    : (snap.patient?.full_name ?? snap.visit.visit_number)
                const snapRoomItems: PaperBillLine[] = snapIsAdmitted
                  ? snap.roomLines.map((line) => {
                      const unitLabel =
                        line.unit_name === 'night'
                          ? t('cashier:bill.nights', { count: line.quantity })
                          : t('cashier:bill.days', { count: line.quantity })
                      const startStr = formatDate(
                        line.started_at,
                        lang,
                        timeZone,
                      )
                      const endStr = formatDate(
                        line.ended_at ?? new Date().toISOString(),
                        lang,
                        timeZone,
                      )
                      return {
                        id: `room-so-far:${line.bed_stay_id}`,
                        name: `${[line.room_name, line.bed_label].filter(Boolean).join(', ')} — ${unitLabel} (${t('cashier:paper.dateRange', { start: startStr, end: endStr })})`,
                        unitLabel: line.unit_name,
                        quantity: line.quantity,
                        unitPrice: line.unit_price,
                        amount: line.amount,
                        cancelled: false,
                        isRoom: true,
                      }
                    })
                  : []
                const snapItems: PaperBillLine[] = [
                  ...snap.billItems.map((it) => ({
                    id: it.id,
                    name:
                      it.kind === 'room'
                        ? formatSavedRoomItemName(it, snap.roomLines)
                        : it.name,
                    unitLabel: it.unit_name,
                    unitSize: it.unit_size,
                    quantity: it.quantity,
                    unitPrice: it.unit_price,
                    amount: it.amount,
                    cancelled: Boolean(it.cancelled_at),
                    isRoom: it.kind === 'room',
                    isProduct: it.kind === 'product',
                  })),
                  ...snapRoomItems,
                ]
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
              })()
            : null}
      </PrintPortal>

      {changeBedOpen &&
      isAdmitted &&
      activeBedStay &&
      visit?.admitted_at &&
      bedData ? (
        <ChangeBedDialog
          open={changeBedOpen}
          onOpenChange={setChangeBedOpen}
          hospitalCode={normalizedCode}
          clinicId={clinicId}
          visitId={visitId}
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
                visitId,
                roomServiceId,
                bedLabel,
                changedAt,
              })
              setChangeBedOpen(false)
            })
          }}
        />
      ) : null}

      <Dialog open={undoDischargeOpen} onOpenChange={setUndoDischargeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('cashier:admission.undoTitle')}</DialogTitle>
            <DialogDescription>
              {t('cashier:admission.undoBody')}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!undoReason.trim()) return
              const reason = undoReason.trim()
              void runLocked(async () => {
                await undoDischargeOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  visitId,
                  reason,
                })
                setUndoDischargeOpen(false)
              })
            }}
          >
            <Field
              label={t('cashier:admission.undoReason')}
              value={undoReason}
              onChange={setUndoReason}
              maxLength={240}
              autoFocus
            />
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setUndoDischargeOpen(false)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="submit"
                variant="main"
                disabled={submitting || !undoReason.trim()}
              >
                {t('cashier:admission.undoDischarge')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
