import {
  lazy,
  Suspense,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  WsEmptyState,
  type WsMenuOption,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useHospitalDayTick, useVisitBedStays } from '@/db/admission'
import type { PendingVisitMeta } from '@/db/billDrafts'
import {
  readBillSnapshotForPrint,
  useBillDetail,
  useEarlierVisitsForPatient,
  usePendingBillPatientInfo,
  type CatalogBillItemOption,
} from '@/db/cashier'
import type { ClinicRecord, PaymentRecord } from '@/db/types'
import { useReceiptOutput } from '@/db/receiptOutput'
import { BillDetailsPanel } from '@/features/cashier/BillDetailsPanel'
import { BillPaper, type BillPrintJob } from '@/features/cashier/BillPaper'
import { billTableRows } from '@/features/cashier/billRows'
import type { BillTableRow } from '@/features/cashier/cashierWorkspaceTypes'
import { PaymentPanelFrame } from '@/features/cashier/PaymentPanelFrame'
import type { SavedPaymentInfo } from '@/features/cashier/PaymentSavedView'
import { ReceivePaymentPanel } from '@/features/cashier/ReceivePaymentPanel'
import type { useActiveStaff } from '@/db/useActiveStaff'
import { useBillDraft } from '@/features/cashier/useBillDraft'
import { useBillLineEditing } from '@/features/cashier/useBillLineEditing'
import { useMobileRequests } from '@/features/cashier/useMobileRequests'
import { useRoomLineName } from '@/features/cashier/useRoomLineName'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { readPaperDocument, receiptFilename } from '@/lib/paperDocument'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { billDraftPayload, billDraftSums } from '@/rules/billDraft'
import {
  computePaymentRefundEligibility,
  isUnpaidWalkIn,
  isWalkInSaleLocked,
} from '@/rules/cashier'
import { roleAllowsAction, type ActionCode } from '@/rules/permissions'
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
  startMobileMoneyRequest,
  waitForVisitOpsSynced,
} from '@/sync/mobileMoney'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordBillTakeOffReturnOp } from '@/sync/stockApply'
import { readReceiptFont } from '@/sync/receiptOutput'

const AdmitPatientPopup = lazy(() =>
  import('@/features/cashier/AdmitPatientPopup').then((m) => ({
    default: m.AdmitPatientPopup,
  })),
)
const DischargePatientPopup = lazy(() =>
  import('@/features/cashier/DischargePatientPopup').then((m) => ({
    default: m.DischargePatientPopup,
  })),
)
const ChangeBedDialog = lazy(() =>
  import('@/features/cashier/ChangeBedDialog').then((m) => ({
    default: m.ChangeBedDialog,
  })),
)
const UndoDischargePopup = lazy(() =>
  import('@/features/cashier/UndoDischargePopup').then((m) => ({
    default: m.UndoDischargePopup,
  })),
)
const CancelItemPopup = lazy(() =>
  import('@/features/cashier/CancelItemPopup').then((m) => ({
    default: m.CancelItemPopup,
  })),
)
const SetMissingPricePopup = lazy(() =>
  import('@/features/cashier/SetMissingPricePopup').then((m) => ({
    default: m.SetMissingPricePopup,
  })),
)
const PaymentEarlierPopup = lazy(() =>
  import('@/features/cashier/PaymentEarlierPopup').then((m) => ({
    default: m.PaymentEarlierPopup,
  })),
)
const RefundPaymentDialog = lazy(() =>
  import('@/features/cashier/RefundPaymentDialog').then((m) => ({
    default: m.RefundPaymentDialog,
  })),
)
const CorrectPaymentDialog = lazy(() =>
  import('@/features/cashier/CorrectPaymentDialog').then((m) => ({
    default: m.CorrectPaymentDialog,
  })),
)
const IdentifyPatientPopup = lazy(() =>
  import('@/features/cashier/IdentifyPatientPopup').then((m) => ({
    default: m.IdentifyPatientPopup,
  })),
)

/** Time for a closing pop-up to give the cursor back before we move it. */
const FOCUS_DELAY_MS = 60

/** The cursor is in a field of the page itself, not of a closing pop-up. */
function isTypingOnPage(): boolean {
  const el = document.activeElement
  return el instanceof HTMLInputElement && !el.closest('[role="dialog"]')
}

type OpenPopup =
  | { kind: 'cancel' | 'price'; row: BillTableRow }
  | { kind: 'refund' | 'correct'; payment: PaymentRecord }
  | { kind: 'identify' | 'earlier' | 'bed' | 'undo_discharge' }

/** What the page around the bill may ask of it. */
export interface CashierBillHandle {
  /** The bill was chosen again: the message about the last payment makes room. */
  showPayment: () => void
  /** Saves typed rows before the page shows something else. */
  saveTyped: () => Promise<void>
  /** Adds a scanned product when the cursor is in the search of this bill. */
  addScanned: (opt: CatalogBillItemOption) => boolean
}

export interface CashierBillProps {
  ref?: React.Ref<CashierBillHandle>
  hospitalCode: string
  clinic: ClinicRecord
  visitId: string
  staff: ReturnType<typeof useActiveStaff>
  /** For the offices: only the bill, nothing to change. */
  readOnly?: boolean
  pendingFromPage?: PendingVisitMeta
  depositMode?: boolean
  /** Pop-up that belongs to the address. */
  addressPopup?: 'admit' | 'discharge' | null
  /** Counts up each time the cursor should go to Cash received. */
  cashFocus?: number
  nextBill?: { visitId: string; name: string } | null
  billBack?: { label: string; onClick: () => void }
  payBack?: { label: string; onClick: () => void }
  billClassName?: string
  payClassName?: string
  onOpenBill: (visitId: string) => void
  onBackToQueue: () => void
  onNewBill?: () => void
  onGoToPayment?: () => void
  onReturnToAdmitted?: () => void
}

/**
 * One bill with everything that can be done to it: its panel, its payment
 * and the pop-ups that belong to it. The page shows a new one for each bill.
 */
export function CashierBill({
  ref,
  hospitalCode,
  clinic,
  visitId,
  staff,
  readOnly = false,
  pendingFromPage,
  depositMode = false,
  addressPopup = null,
  cashFocus = 0,
  nextBill = null,
  billBack,
  payBack,
  billClassName,
  payClassName,
  onOpenBill,
  onBackToQueue,
  onNewBill,
  onGoToPayment,
  onReturnToAdmitted,
}: CashierBillProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language
  const navigate = useNavigate()
  const { staffId, staffName, roles, deviceId } = staff
  const { currency, time_zone: timeZone } = clinic
  const actor = { hospitalCode, clinicId: clinic.id, staffId, deviceId }
  const { online } = useSyncSnapshot(hospitalCode)
  const receiptOutput = useReceiptOutput(hospitalCode)
  const { submitting, runLocked } = useSubmitLock()

  /** Nobody logged in only happens where a single page is tested. */
  const may = (action: ActionCode) =>
    !readOnly && (roles.length === 0 || roleAllowsAction(roles, action))
  const canEdit = may('bill.add_items')
  const canAdmit = may('visit.admit')
  const canTakePayment = may('payment.record')
  const canSetPrice = !readOnly && roleAllowsAction(roles, 'bill.set_price')

  const { data: detail, loading } = useBillDetail(
    hospitalCode,
    clinic.id,
    visitId,
  )
  const visit = detail?.visit ?? null
  const draft = useBillDraft({
    hospitalCode,
    staffId,
    visitId,
    isSaved: visit !== null,
    savedItems: detail?.billItems,
    pendingFromPage,
  })
  const pending = draft.pendingVisit
  const pendingInfo = usePendingBillPatientInfo(
    hospitalCode,
    clinic.id,
    visit ? null : pending?.patient_id,
  )
  const patient = detail?.patient ?? pendingInfo?.patient ?? null
  const debt = visit ? detail : pendingInfo
  const earlierVisits = useEarlierVisitsForPatient(
    hospitalCode,
    patient?.id,
    visitId,
  )
  const isWalkIn = Boolean((visit ?? pending)?.is_walk_in)
  const isEmergency = Boolean((visit ?? pending)?.is_emergency)
  const isAdmitted = Boolean(visit?.admitted_at && !visit.discharged_at)
  const saleLocked = isWalkInSaleLocked(visit, detail?.payments ?? [])
  const canAddItems = canEdit && !saleLocked

  // Room of someone who is in a bed now, or was until discharge.
  const beds = useVisitBedStays(hospitalCode, visitId)
  const dayTick = useHospitalDayTick(timeZone)
  const roomRule = (visit?.room_charge_rule ??
    clinic.room_charge_rule) as RoomChargeRule
  const roomCharges = useMemo(() => {
    if (!visit?.admitted_at || !beds) return null
    return computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: visit.discharged_at ?? new Date().toISOString(),
      rule: roomRule,
      timeZone,
      bedStays: beds.stays.map((stay) => ({
        ...stay,
        room_name: beds.roomNames.get(stay.room_service_id) ?? '',
      })),
    })
    // The room grows when a new day begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visit?.admitted_at,
    visit?.discharged_at,
    beds,
    roomRule,
    timeZone,
    dayTick,
  ])
  const { nameOfItem } = useRoomLineName(timeZone)
  const bedLabel = (stay: { room_service_id: string; bed_label: string }) =>
    [beds?.roomNames.get(stay.room_service_id), stay.bed_label]
      .filter(Boolean)
      .join(' · ')
  const currentStay = beds?.stays.filter((s) => s.ended_at === null).at(-1)
  const lastStay = beds?.stays.filter((s) => s.ended_at !== s.started_at).at(-1)

  const rows = billTableRows({
    detail,
    draftLines: canAddItems ? draft.lines : [],
    roomLines: isAdmitted ? (roomCharges?.lines ?? []) : [],
    nameOfItem: (item) => nameOfItem(item, roomCharges?.lines ?? []),
  })
  const typed = billDraftSums(canAddItems ? draft.lines : [])
  const totals = computeBillTotalsWithRoom({
    savedTotal: (detail?.totals?.total ?? 0) + typed.total,
    paid: detail?.totals?.paid ?? 0,
    roomSoFarTotal: isAdmitted ? (roomCharges?.totalAmount ?? 0) : 0,
  })
  const missingPrices =
    (detail?.totals?.missing_prices ?? 0) + typed.missingPrices

  const patientLabel = isWalkIn
    ? visit?.buyer_name?.trim() ||
      draft.buyerName.trim() ||
      t('cashier:status.walk_in')
    : patient?.is_unknown_patient
      ? t('cashier:newPatient.unknownPatient')
      : (patient?.full_name ?? visit?.visit_number ?? t('cashier:newBill'))
  const billLine = [patientLabel, visit?.visit_number]
    .filter(Boolean)
    .join(' · ')

  const status =
    missingPrices > 0
      ? { tone: 'warn' as const, label: t('cashier:status.price_needed') }
      : isAdmitted
        ? { tone: 'ok' as const, label: t('cashier:admission.admitted') }
        : rows.length === 0 && totals.paid === 0
          ? { tone: 'info' as const, label: t('cashier:status.no_items') }
          : isWalkIn && (!visit || isUnpaidWalkIn(visit, totals.paid))
            ? {
                tone: 'warn' as const,
                label: t('cashier:status.waitingForPayment'),
              }
            : totals.balance < 0
              ? { tone: 'info' as const, label: t('cashier:status.credit') }
              : totals.balance === 0
                ? { tone: 'ok' as const, label: t('cashier:status.paid') }
                : totals.paid > 0
                  ? {
                      tone: 'warn' as const,
                      label: t('cashier:status.part_paid'),
                    }
                  : {
                      tone: 'unpaid' as const,
                      label: t('cashier:status.unpaid'),
                    }

  const [popup, setPopup] = useState<OpenPopup | null>(null)
  const [saved, setSaved] = useState<SavedPaymentInfo | null>(null)
  const [printJob, setPrintJob] = useState<BillPrintJob | null>(null)
  const cashInputRef = useRef<HTMLInputElement>(null)
  const addItemInputRef = useRef<HTMLInputElement>(null)

  /** False when the paper could not be made ready. */
  const print = async (
    job:
      | { kind: 'bill' }
      | {
          kind: 'payment'
          payment: PaymentRecord
          isCopy: boolean
          output?: 'print' | 'download' | 'both'
        },
  ): Promise<boolean> => {
    try {
      const snapshot = await readBillSnapshotForPrint(hospitalCode, visitId)
      if (!snapshot) return false
      const output =
        job.kind === 'payment'
          ? (job.output ??
            (job.isCopy
              ? 'print'
              : receiptOutput === 'printer'
                ? 'both'
                : 'download'))
          : undefined
      setPrintJob({
        ...job,
        ...(job.kind === 'payment' ? { output } : {}),
        snapshot,
        key: Date.now(),
      })
      return true
    } catch {
      return false
    }
  }
  const showSaved = async (
    payment: PaymentRecord,
    changeGiven: number | null,
  ) => {
    const printed = await print({ kind: 'payment', payment, isCopy: false })
    setSaved({
      visitId,
      payment,
      changeGiven,
      printFailed: !printed,
      receiptStatus: 'preparing',
    })
  }

  const mobile = useMobileRequests({
    hospitalCode,
    staffId,
    visitId,
    payments: detail?.payments,
    onPaid: (payment) => void showSaved(payment, null),
  })

  // An item given earlier keeps its own day on an older or finished bill.
  const [givenDate, setGivenDate] = useState<string | null>(null)
  const [givenTime, setGivenTime] = useState<string | null>(null)
  const isOlderBill = Boolean(
    visit &&
    (visit.discharged_at ||
      todayIsoDateInTimeZone(new Date(visit.opened_at), timeZone) !==
        todayIsoDateInTimeZone(new Date(), timeZone)),
  )
  const nowParts = dateTimeInputPartsInTimeZone(new Date(), timeZone)
  const givenParts = {
    date: givenDate ?? nowParts.date,
    time: givenTime ?? nowParts.time,
  }
  const typedGivenAt =
    isOlderBill &&
    (givenDate !== null || givenTime !== null) &&
    givenParts.date &&
    givenParts.time
      ? localHospitalDateTimeToIso(givenParts.date, givenParts.time, timeZone)
      : null

  const editing = useBillLineEditing({
    hospitalCode,
    lines: draft.lines,
    allowUnpriced: isEmergency || Boolean(visit?.admitted_at),
    onChange: draft.changeLines,
  })
  const addItem = (opt: CatalogBillItemOption, inHand = false) =>
    canAddItems && editing.add({ ...opt, givenAt: typedGivenAt }, inHand)

  const pendingToSave = () =>
    visit || !pending
      ? undefined
      : {
          ...pending,
          buyer_name: isWalkIn ? draft.buyerName.trim() || null : null,
        }

  /** A walk-in is saved with its payment, so it stays typed until then. */
  const saveTyped = async (evenWalkIn = false) => {
    if (!canAddItems || draft.lines.length === 0) return
    if (!visit && (!pending || (isWalkIn && !evenWalkIn))) return
    await draft.settle()
    await addBillItemsOp({
      ...actor,
      visitId,
      items: billDraftPayload(draft.lines),
      clearDraftScreen: draft.screen,
      pendingVisit: pendingToSave(),
    })
    draft.empty()
  }

  useImperativeHandle(ref, () => ({
    showPayment: () => setSaved(null),
    saveTyped,
    addScanned: (opt) =>
      canAddItems &&
      document.activeElement === addItemInputRef.current &&
      addItem(opt, true),
  }))

  const cashFocusSeen = useRef(cashFocus)
  useEffect(() => {
    if (cashFocus === 0) return
    const askedNow = cashFocusSeen.current !== cashFocus
    cashFocusSeen.current = cashFocus
    // At once, so that no digit is lost; again when a pop-up has closed.
    // A bill that only finishes opening never takes the cursor from somebody
    // who is typing in another field.
    if (askedNow || !isTypingOnPage()) cashInputRef.current?.focus()
    const timer = window.setTimeout(() => {
      if (document.activeElement instanceof HTMLInputElement) return
      cashInputRef.current?.focus()
    }, FOCUS_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [cashFocus, loading, draft.loaded])

  const openAddressPopup = (name: 'admit' | 'discharge') => {
    void runLocked(async () => {
      await saveTyped()
      void navigate(
        hospitalPath(hospitalCode, `cashier/bill/${visitId}/${name}`),
      )
    })
  }
  const leaveAddressPopup = (state?: { depositMode: boolean }) => {
    void navigate(hospitalPath(hospitalCode, `cashier/bill/${visitId}`), {
      replace: true,
      state,
    })
  }

  const savePayment = async (payment: {
    amount: number
    method: string
    reference: string | null
    takenAt: string
  }) => {
    await draft.settle()
    const result = await saveDraftAndRecordPaymentOp({
      ...actor,
      visitId,
      draftItems: billDraftPayload(canAddItems ? draft.lines : []),
      payment: { kind: isAdmitted ? 'deposit' : 'payment', ...payment },
      clearDraftScreen: canAddItems ? draft.screen : undefined,
      pendingVisit: pendingToSave(),
    })
    if (canAddItems) draft.empty()
    return result.payment
  }

  const sendRequest = async (request: {
    method: string
    amount: number
    phone: string
    confirmReplace: boolean
  }) => {
    const failed = (code: string) => ({
      ok: false,
      error: t(`cashier:bill.mobileMoney.errors.${code}`, {
        defaultValue: t('cashier:bill.mobileMoney.errors.request_failed'),
      }),
    })
    if (!deviceId) return failed('missing_device')
    // The server must know the bill before a phone is asked to pay it.
    await saveTyped(true)
    const synced = await waitForVisitOpsSynced(hospitalCode, visitId)
    if (!synced.ok) return failed(synced.error)
    const result = await startMobileMoneyRequest({
      id: crypto.randomUUID(),
      hospitalCode,
      staffId,
      deviceId,
      visitId,
      ...request,
    })
    return result.ok ? { ok: true } : failed(result.error)
  }

  const takeOffReturn = (row: BillTableRow) => {
    const count = row.returnedNotTakenOffUnits
    void runLocked(async () => {
      if (
        row.netDispensedSmallest === 0 &&
        !row.hasReturnLine &&
        count >= row.quantity
      ) {
        await cancelBillItemOp({
          ...actor,
          billItemId: row.id,
          reason: t('cashier:returns.cancelReason'),
        })
      } else {
        await recordBillTakeOffReturnOp({
          ...actor,
          payload: {
            id: crypto.randomUUID(),
            visit_id: visitId,
            takes_back_item_id: row.id,
            quantity: count,
            given_at: row.givenAt,
          },
        })
      }
      appFeedback.showToast({
        message: t('cashier:returns.takenOffToast', { count, name: row.name }),
      })
    })
  }

  if (loading || !draft.loaded) {
    return (
      <>
        <WorkspacePanel
          slot="ws-bill"
          dividerRight
          ariaLabel={t('cashier:ws.billDetails')}
          className={billClassName}
        >
          {null}
        </WorkspacePanel>
        {readOnly ? null : (
          <PaymentPanelFrame className={payClassName}>{null}</PaymentPanelFrame>
        )}
      </>
    )
  }

  if (!visit && !pending) {
    return (
      <WorkspacePanel
        slot="ws-bill"
        ariaLabel={t('cashier:ws.billDetails')}
        className={billClassName}
      >
        <WsEmptyState
          icon="receipt"
          title={t('cashier:bill.billNotFoundTitle')}
          body={t('cashier:bill.billNotFoundBody')}
          action={
            <Button type="button" variant="main" onClick={onBackToQueue}>
              {t('cashier:bill.backToCashier')}
            </Button>
          }
        />
      </WorkspacePanel>
    )
  }

  const menu: WsMenuOption[] = []
  if (canAdmit && isAdmitted) {
    menu.push(
      {
        label: t('cashier:admission.changeBed'),
        onSelect: () => setPopup({ kind: 'bed' }),
      },
      {
        label: t('cashier:admission.discharge'),
        onSelect: () => openAddressPopup('discharge'),
      },
    )
  } else if (canAdmit && visit?.discharged_at) {
    menu.push({
      label: t('cashier:admission.undoDischarge'),
      onSelect: () => setPopup({ kind: 'undo_discharge' }),
    })
  } else if (canAdmit && !isWalkIn && (visit || draft.lines.length > 0)) {
    menu.push({
      label: t('cashier:admission.admit'),
      onSelect: () => openAddressPopup('admit'),
    })
  }
  if (
    canEdit &&
    visit &&
    (isWalkIn ||
      patient?.is_unknown_patient ||
      (isEmergency && patient?.sex === 'unknown'))
  ) {
    menu.push({
      label: t('cashier:bill.addPatientDetails'),
      onSelect: () => setPopup({ kind: 'identify' }),
    })
  }
  if (canTakePayment && visit && !isWalkIn) {
    menu.push({
      label: t('cashier:ws.paymentTakenEarlier'),
      onSelect: () => setPopup({ kind: 'earlier' }),
    })
  }

  const canPrintBill = isWalkIn
    ? totals.paid > 0 && totals.balance <= 0
    : visit !== null || draft.lines.length > 0

  return (
    <>
      <BillDetailsPanel
        hospitalCode={hospitalCode}
        clinicId={clinic.id}
        currency={currency}
        timeZone={timeZone}
        readOnly={readOnly}
        back={billBack}
        detail={detail}
        patient={patient}
        patientLabel={patientLabel}
        status={status}
        isWalkIn={isWalkIn}
        isEmergency={isEmergency}
        admission={
          isAdmitted && currentStay && beds
            ? {
                place: bedLabel(currentStay),
                stays: beds.stays
                  .filter((s) => s.ended_at !== s.started_at)
                  .map((s) => ({
                    id: s.id,
                    place: bedLabel(s),
                    startedAt: s.started_at,
                    endedAt: s.ended_at,
                  })),
                onChangeBed:
                  canAdmit && !readOnly
                    ? () => setPopup({ kind: 'bed' })
                    : undefined,
                onDischarge:
                  canAdmit && !readOnly
                    ? () => openAddressPopup('discharge')
                    : undefined,
              }
            : null
        }
        rows={rows}
        rowActions={{
          ...(canAddItems
            ? {
                onQuantity: editing.setQuantity,
                onUnit: editing.setUnit,
                onRemove: editing.remove,
              }
            : {}),
          onCancel: may('bill.cancel_item')
            ? (row) => setPopup({ kind: 'cancel', row })
            : undefined,
          onSetPrice: canSetPrice
            ? (row) => setPopup({ kind: 'price', row })
            : undefined,
          onTakeOffReturn: may('bill.take_off_return')
            ? takeOffReturn
            : undefined,
        }}
        onAddItem={canAddItems ? (opt) => addItem(opt) : undefined}
        itemEditingNote={
          saleLocked && !readOnly
            ? t(
                draft.lines.length > 0
                  ? 'cashier:receiptOutput.closedSaleDraft'
                  : 'cashier:receiptOutput.closedSale',
              )
            : undefined
        }
        addItemInputRef={addItemInputRef}
        givenAt={
          canAddItems && isOlderBill
            ? { ...givenParts, onDate: setGivenDate, onTime: setGivenTime }
            : undefined
        }
        buyerName={
          isWalkIn && !visit
            ? { value: draft.buyerName, onChange: draft.changeBuyerName }
            : undefined
        }
        earlierVisits={earlierVisits}
        total={totals.total}
        paid={totals.paid}
        balance={totals.balance}
        missingPrices={missingPrices}
        canSetPrice={canSetPrice}
        canChangePayments={canTakePayment}
        olderDebt={
          !readOnly && debt && debt.olderDebtTotal > 0
            ? {
                total: debt.olderDebtTotal,
                onView: debt.oldestDebtVisitId
                  ? () => onOpenBill(debt.oldestDebtVisitId ?? '')
                  : undefined,
              }
            : null
        }
        menu={menu}
        onPrintBill={
          canPrintBill
            ? () =>
                void runLocked(async () => {
                  await saveTyped()
                  await print({ kind: 'bill' })
                })
            : undefined
        }
        onPrintPayment={(payment) =>
          void print({ kind: 'payment', payment, isCopy: true })
        }
        onDownloadPayment={(payment) =>
          void print({
            kind: 'payment',
            payment,
            isCopy: true,
            output: 'download',
          })
        }
        onRefundPayment={(payment) => setPopup({ kind: 'refund', payment })}
        onCorrectPayment={(payment) => setPopup({ kind: 'correct', payment })}
        onOpenPatient={
          patient && !readOnly
            ? () =>
                void runLocked(async () => {
                  await saveTyped()
                  void navigate(
                    hospitalPath(hospitalCode, `patients/${patient.id}`),
                  )
                })
            : undefined
        }
        onOpenVisit={onOpenBill}
        onGoToPayment={canTakePayment ? onGoToPayment : undefined}
        className={billClassName}
      />

      {canTakePayment ? (
        <ReceivePaymentPanel
          back={payBack}
          className={payClassName}
          currency={currency}
          clinicMethods={clinic.payment_methods}
          requestMethods={clinic.payment_request_methods ?? []}
          isOnline={online}
          isSample={clinic.is_sample}
          patientPhone={patient?.phone ?? null}
          balance={totals.balance}
          missingPriceCount={missingPrices}
          isWalkIn={isWalkIn}
          isEmergency={isEmergency}
          isAdmitted={isAdmitted}
          depositMode={depositMode && isAdmitted}
          waitingRequest={mobile.waiting}
          latestRequest={mobile.latest}
          stoppedWaiting={mobile.stoppedWaiting}
          checkingRequest={mobile.checking}
          submitting={submitting}
          cashInputRef={cashInputRef}
          saved={saved}
          nextBillName={nextBill?.name ?? null}
          canDispenseNow={
            roleAllowsAction(roles, 'dispense.record') &&
            (detail?.totals?.drugs_to_give ?? 0) > 0
          }
          onSave={async ({ changeGiven, ...payment }) => {
            await runLocked(async () => {
              const record = await savePayment({
                ...payment,
                takenAt: new Date().toISOString(),
              })
              await showSaved(record, changeGiven)
            })
          }}
          onSendRequest={async (request) =>
            (await runLocked(() => sendRequest(request))) ?? { ok: true }
          }
          onCheckRequest={() => void mobile.check()}
          onStopWaiting={() => void mobile.stopWaiting()}
          onPrintAgain={() => {
            if (!saved) return
            const { payment, printFailed } = saved
            void print({
              kind: 'payment',
              payment,
              isCopy: !printFailed,
              output: 'download',
            }).then((printed) => {
              if (printed) setSaved({ ...saved, printFailed: false })
            })
          }}
          onNextBill={() =>
            nextBill ? onOpenBill(nextBill.visitId) : onBackToQueue()
          }
          onTakeRest={() => setSaved(null)}
          onDispenseNow={() =>
            void navigate(
              hospitalPath(hospitalCode, `pharmacy/dispense/${visitId}`),
            )
          }
          onNewBill={() => onNewBill?.()}
          onPayLater={() =>
            void runLocked(async () => {
              await saveTyped()
              if (nextBill) onOpenBill(nextBill.visitId)
              else onBackToQueue()
            })
          }
          onBackToQueue={onBackToQueue}
          onReturnToAdmitted={onReturnToAdmitted}
        />
      ) : null}

      {editing.stockQuestion}

      <Suspense fallback={null}>
        {popup?.kind === 'cancel' ? (
          <CancelItemPopup
            itemLine={[
              popup.row.name,
              popup.row.amount !== null
                ? formatMoney(popup.row.amount, currency, lang, true)
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            submitting={submitting}
            onClose={() => setPopup(null)}
            onConfirm={(reason) =>
              void runLocked(async () => {
                await cancelBillItemOp({
                  ...actor,
                  billItemId: popup.row.id,
                  reason,
                })
                setPopup(null)
              })
            }
          />
        ) : null}

        {popup?.kind === 'price' ? (
          <SetMissingPricePopup
            itemLine={t('cashier:ws.itemTimes', {
              name: popup.row.name,
              count: popup.row.quantity,
            })}
            currency={currency}
            submitting={submitting}
            onClose={() => setPopup(null)}
            onConfirm={(unitPrice) =>
              void runLocked(async () => {
                await setBillItemPriceOp({
                  ...actor,
                  billItemId: popup.row.id,
                  unitPrice,
                })
                setPopup(null)
              })
            }
          />
        ) : null}

        {popup?.kind === 'earlier' ? (
          <PaymentEarlierPopup
            open
            currency={currency}
            timeZone={timeZone}
            clinicMethods={clinic.payment_methods}
            balance={totals.balance}
            isAdmitted={isAdmitted}
            submitting={submitting}
            onClose={() => setPopup(null)}
            onSave={async ({ takenAtIso, ...payment }) => {
              await runLocked(async () => {
                const record = await savePayment({
                  ...payment,
                  takenAt: takenAtIso,
                })
                setPopup(null)
                await showSaved(record, null)
              })
            }}
          />
        ) : null}

        {popup?.kind === 'refund' ? (
          <RefundPaymentDialog
            open
            onOpenChange={(open) => !open && setPopup(null)}
            payment={popup.payment}
            patientLabel={patientLabel}
            remainingRefundable={
              computePaymentRefundEligibility(
                popup.payment,
                detail?.payments ?? [],
              ).remainingRefundable
            }
            visitBalance={totals.balance}
            clinicMethods={clinic.payment_methods}
            currency={currency}
            onConfirmRefund={async (refund) => {
              const result = await refundPaymentOp({
                ...actor,
                visitId,
                correctsPaymentId: popup.payment.id,
                ...refund,
              })
              setPopup(null)
              await print({
                kind: 'payment',
                payment: result.refund,
                isCopy: false,
              })
            }}
          />
        ) : null}

        {popup?.kind === 'correct' ? (
          <CorrectPaymentDialog
            open
            onOpenChange={(open) => !open && setPopup(null)}
            payment={popup.payment}
            visitBalance={totals.balance}
            clinicMethods={clinic.payment_methods}
            currency={currency}
            onConfirmCorrect={async (correction) => {
              const result = await correctPaymentOp({
                ...actor,
                visitId,
                correctsPaymentId: popup.payment.id,
                ...correction,
              })
              setPopup(null)
              await print({
                kind: 'payment',
                payment: result.replacement ?? result.correction,
                isCopy: false,
              })
            }}
          />
        ) : null}

        {popup?.kind === 'identify' ? (
          <IdentifyPatientPopup
            {...actor}
            currency={currency}
            timeZone={timeZone}
            billLabel={billLine}
            excludePatientId={patient?.id ?? null}
            onClose={() => setPopup(null)}
            onLink={async (targetPatientId) => {
              await moveVisitOp({ ...actor, visitId, targetPatientId })
              setPopup(null)
            }}
          />
        ) : null}

        {popup?.kind === 'bed' && visit?.admitted_at && currentStay && beds ? (
          <ChangeBedDialog
            subtitle={billLine}
            onClose={() => setPopup(null)}
            hospitalCode={hospitalCode}
            clinicId={clinic.id}
            visitId={visitId}
            admittedAt={visit.admitted_at}
            rule={roomRule}
            timeZone={timeZone}
            currency={currency}
            allStays={beds.stays}
            roomNames={beds.roomNames}
            currentStay={currentStay}
            submitting={submitting}
            onConfirm={(change) =>
              void runLocked(async () => {
                await changeBedOp({ ...actor, visitId, ...change })
                setPopup(null)
              })
            }
          />
        ) : null}

        {popup?.kind === 'undo_discharge' ? (
          <UndoDischargePopup
            subtitle={billLine}
            previousRoom={lastStay ? bedLabel(lastStay) : ''}
            submitting={submitting}
            onClose={() => setPopup(null)}
            onConfirm={(reason) =>
              void runLocked(async () => {
                await undoDischargeOp({ ...actor, visitId, reason })
                setPopup(null)
              })
            }
          />
        ) : null}

        {addressPopup === 'admit' && canAdmit && !isAdmitted ? (
          <AdmitPatientPopup
            hospitalCode={hospitalCode}
            visitId={visitId}
            onClose={() => leaveAddressPopup()}
            onAdmitted={(takeDeposit) => {
              // The deposit comes next, not the payment saved before it.
              if (takeDeposit) setSaved(null)
              leaveAddressPopup(takeDeposit ? { depositMode: true } : undefined)
            }}
          />
        ) : null}

        {addressPopup === 'discharge' && canAdmit ? (
          <DischargePatientPopup
            hospitalCode={hospitalCode}
            visitId={visitId}
            onClose={() => leaveAddressPopup()}
            onDischarged={() => leaveAddressPopup()}
          />
        ) : null}
      </Suspense>

      <PrintPortal
        triggerKey={printJob?.key ?? null}
        autoPrint={
          printJob?.kind !== 'payment' || printJob.output !== 'download'
        }
        onReady={
          printJob?.kind === 'payment' && printJob.output !== 'print'
            ? async (root) => {
                const job = printJob
                const document = readPaperDocument(root)
                const [
                  { createPaperPdfOffThread },
                  { downloadPaperPdf },
                  font,
                ] = await Promise.all([
                  import('@/lib/paperPdfClient'),
                  import('@/lib/downloadPdf'),
                  readReceiptFont(),
                ])
                const bytes = await createPaperPdfOffThread(document, font)
                downloadPaperPdf(
                  bytes,
                  receiptFilename(job.payment.receipt_number),
                )
                setSaved((current) =>
                  current?.payment.id === job.payment.id
                    ? {
                        ...current,
                        printFailed: false,
                        receiptStatus:
                          job.output === 'both' ? 'both' : 'download',
                      }
                    : current,
                )
              }
            : undefined
        }
        onOutputError={() => {
          if (printJob?.kind !== 'payment') return
          const paymentId = printJob.payment.id
          setSaved((current) =>
            current?.payment.id === paymentId
              ? { ...current, printFailed: true }
              : current,
          )
          appFeedback.showToast({
            tone: 'warn',
            message: t('cashier:receiptOutput.failed'),
          })
        }}
        onAfterPrint={() => setPrintJob(null)}
      >
        {printJob ? (
          <BillPaper job={printJob} clinic={clinic} staffName={staffName} />
        ) : null}
      </PrintPortal>
    </>
  )
}
