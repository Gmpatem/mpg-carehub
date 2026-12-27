import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { isPopupOpen } from '@/components/shared/Popup'
import { useHospitalDayTick, useVisitBedStays } from '@/db/admission'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { findProductUnitByBarcodeForStock, useDispenseDetail } from '@/db/stock'
import type { ClinicRecord, ProductUnitRecord } from '@/db/types'
import {
  billItemsOf,
  draftFromProduct,
  showScannedDraft,
  type DrugDraft,
} from '@/features/pharmacy/drugDrafts'
import {
  careComesFirst,
  isAdmittedNow,
  waitingStatus,
} from '@/features/pharmacy/waitingStatus'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { registerScannerClaim, type ScanEvent } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { isUnpaidWalkIn } from '@/rules/cashier'
import {
  addPick,
  allocateRows,
  isAddedAfterPayment,
  picksTotal,
  pickWithUnit,
  smallestOfPick,
  type DispenseRowStock,
} from '@/rules/dispense'
import { computeNotKnownBatchId } from '@/rules/stock'
import { addBillItemsOp } from '@/sync/cashierOps'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordDispenseOp } from '@/sync/stockApply'

export interface DispenseRow {
  id: string
  /** 'draft' is not on the bill yet; it goes on it when it is given out. */
  source: 'bill' | 'draft'
  /** Added after the patient paid, or not saved yet: stands out in the list. */
  isNew: boolean
  productId: string
  name: string
  /** Smallest units that are left to hand over. */
  left: number
  unitName: string
  unitSize: number
  smallestUnitName: string
  unitPrice: number | null
  /** What the quantity box shows, and its unit. */
  quantity: number
  maxQuantity?: number
  quantityUnit: string
  giveNow: number
  checked: number
  stock: DispenseRowStock
  draft?: DrugDraft
  units: readonly ProductUnitRecord[]
  /** What this line costs on the bill. */
  amount: number
  /** Nothing given and nothing paid yet, so it can still come off the bill. */
  untouched: boolean
}

type Question = 'none' | 'not_scanned' | 'count_lower'

export function useDispense({
  hospitalCode,
  clinic,
  visitId,
  staffId,
  deviceId,
  forwarded,
  onAllGiven,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  visitId: string
  staffId: string
  deviceId?: string
  /** Drugs of a new list for a patient who is already here. */
  forwarded?: readonly DrugDraft[]
  /** An ordinary patient has everything. */
  onAllGiven: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const clinicId = clinic.id
  const timeZone = clinic.time_zone ?? null
  const todayIso = todayIsoDateInTimeZone(new Date(), timeZone)
  const draftScreen = `dispense:${visitId}`

  const [drafts, setDrafts] = useState<DrugDraft[]>([])
  const [giveNow, setGiveNow] = useState<Record<string, number>>({})
  const [batches, setBatches] = useState<Record<string, string>>({})
  const [checked, setChecked] = useState<Record<string, number>>({})
  /** Lines that this person put on the bill since the patient was opened. */
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(new Set())
  const [scanUsed, setScanUsed] = useState(false)
  const [question, setQuestion] = useState<Question>('none')
  const [problem, setProblem] = useState('')
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const [openedAt] = useState(() =>
    dateTimeInputPartsInTimeZone(new Date(), timeZone),
  )
  const [givenAtTyped, setGivenAtTyped] = useState<{
    date: string
    time: string
  } | null>(null)
  const { submitting, runLocked } = useSubmitLock()
  const online = useSyncSnapshot(hospitalCode).online

  const detail = useDispenseDetail(
    hospitalCode,
    visitId,
    drafts.map((d) => d.productId),
  )
  const bedData = useVisitBedStays(hospitalCode, visitId)
  const dayTick = useHospitalDayTick(timeZone)

  const latestDrafts = useRef(drafts)
  const changeDrafts = (next: DrugDraft[]) => {
    latestDrafts.current = next
    setDrafts(next)
    void (next.length === 0
      ? clearPersonDraft(hospitalCode, staffId, draftScreen)
      : savePersonDraft(hospitalCode, staffId, draftScreen, {
          addedDrugs: next,
        }))
  }

  const loadedRef = useRef('')
  useEffect(() => {
    if (!staffId || loadedRef.current === staffId) return
    loadedRef.current = staffId
    void readPersonDraft(hospitalCode, staffId, draftScreen).then((saved) => {
      const before = Array.isArray(saved?.data.addedDrugs)
        ? (saved.data.addedDrugs as DrugDraft[])
        : []
      const known = new Set(before.map((d) => d.itemId))
      const fresh = (forwarded ?? []).filter((d) => !known.has(d.itemId))
      const all = [...before, ...fresh]
      if (fresh.length > 0) {
        void savePersonDraft(hospitalCode, staffId, draftScreen, {
          addedDrugs: all,
        })
      }
      latestDrafts.current = all
      setDrafts(all)
    })
  }, [hospitalCode, staffId, draftScreen, forwarded])

  const visit = detail?.visit ?? null
  const isAdmitted = Boolean(visit && isAdmittedNow(visit))
  /** Drugs are prepared here and go on the bill when they are given out. */
  const staged = Boolean(visit && careComesFirst(visit))

  const money = useMemo(() => {
    void dayTick
    const saved = detail?.totals?.total ?? 0
    const paid = detail?.totals?.paid ?? 0
    let total = saved
    if (visit?.admitted_at && bedData && bedData.stays.length > 0) {
      const room = computeRoomCharges({
        admittedAt: visit.admitted_at,
        leavingAt: visit.discharged_at ?? new Date().toISOString(),
        rule: ((visit.room_charge_rule ?? clinic.room_charge_rule) ||
          'per_night') as RoomChargeRule,
        timeZone,
        bedStays: bedData.stays.map((s) => ({
          ...s,
          room_name: bedData.roomNames.get(s.room_service_id) ?? '',
        })),
      }).totalAmount
      total = computeBillTotalsWithRoom({
        savedTotal: saved,
        paid,
        draftTotal: 0,
        roomSoFarTotal: room,
      }).total
    }
    return { total, paid, balance: total - paid }
  }, [detail?.totals, visit, bedData, clinic, timeZone, dayTick])

  const rows = useMemo<DispenseRow[]>(() => {
    if (!detail) return []
    const lastPaymentAt = detail.lastPaymentAt
    const onBill = detail.items
      .filter((d) => d.leftSmallest > 0 && d.item.product_id)
      .map((d) => {
        const give = Math.max(
          0,
          Math.min(d.leftSmallest, giveNow[d.item.id] ?? d.leftSmallest),
        )
        return {
          id: d.item.id,
          source: 'bill' as const,
          isNew:
            !staged &&
            money.balance > 0 &&
            (justAdded.has(d.item.id) ||
              isAddedAfterPayment({
                createdAt: d.item.created_at,
                lastPaymentAt,
                balance: money.balance,
              })),
          productId: d.item.product_id!,
          name: d.item.name,
          left: d.leftSmallest,
          unitName: d.item.unit_name,
          unitSize: d.item.unit_size,
          smallestUnitName: d.product?.smallest_unit_name ?? d.item.unit_name,
          unitPrice: d.item.unit_price,
          quantity: give,
          maxQuantity: d.leftSmallest,
          quantityUnit: d.product?.smallest_unit_name ?? d.item.unit_name,
          giveNow: give,
          units: [],
          amount: d.item.amount ?? 0,
          untouched: detail.paymentCount === 0 && d.dispensedSmallest === 0,
        }
      })
    const notSaved = drafts.map((d) => ({
      id: d.itemId,
      source: 'draft' as const,
      isNew: true,
      productId: d.productId,
      name: d.name,
      left: smallestOfPick(d),
      unitName: d.unitName,
      unitSize: d.unitSize,
      smallestUnitName: d.smallestUnitName ?? d.unitName,
      unitPrice: d.unitPrice,
      quantity: d.quantity,
      quantityUnit: d.unitName,
      giveNow: smallestOfPick(d),
      draft: d,
      units: detail.unitsByProduct.get(d.productId) ?? d.units ?? [],
      amount: (d.unitPrice ?? 0) * d.quantity,
      untouched: true,
    }))
    const all = [
      ...onBill.filter((r) => r.isNew),
      ...onBill.filter((r) => !r.isNew),
      ...notSaved,
    ]
    const stock = allocateRows({
      rows: all,
      batchesByProduct: detail.batchesByProduct,
      pickedBatches: batches,
      todayIso,
      expiryWarningDays: clinic.expiry_warning_days ?? 90,
      notKnownBatchId: (productId) =>
        computeNotKnownBatchId(clinicId, productId),
    })
    return all.map((r) => ({
      ...r,
      checked: checked[r.id] ?? 0,
      stock: stock.get(r.id)!,
    }))
  }, [
    detail,
    staged,
    money.balance,
    giveNow,
    batches,
    checked,
    justAdded,
    drafts,
    todayIso,
    clinic,
    clinicId,
  ])

  const giving = rows.filter((r) => r.giveNow > 0)
  const lowered = rows.some((r) => r.source === 'bill' && r.giveNow < r.left)
  const shortRows = giving.filter((r) => r.stock.shortfall > 0)
  const notScannedRows = scanUsed
    ? giving.filter((r) => r.checked < r.giveNow)
    : []

  const unpaid = !staged && money.balance > 0
  const walkInUnpaid = Boolean(
    visit &&
    !staged &&
    (isUnpaidWalkIn(visit, money.paid) || (visit.is_walk_in && unpaid)),
  )
  /** Why nothing may be handed over yet, or what to look at first. */
  const payment: 'fine' | 'walk_in_wait' | 'walk_in_look' | 'block' | 'warn' =
    walkInUnpaid
      ? online
        ? 'walk_in_wait'
        : 'walk_in_look'
      : unpaid
        ? clinic.unpaid_dispensing === 'block'
          ? 'block'
          : 'warn'
        : 'fine'
  const blocked = payment === 'walk_in_wait' || payment === 'block'

  const setQuantity = (row: DispenseRow, quantity: number) => {
    if (row.source === 'draft') {
      changeDrafts(
        drafts.map((d) => (d.itemId === row.id ? { ...d, quantity } : d)),
      )
      return
    }
    setGiveNow((prev) => ({ ...prev, [row.id]: Math.min(row.left, quantity) }))
  }

  const setUnit = (row: DispenseRow, unitId: string) => {
    changeDrafts(
      drafts.map((d) =>
        d.itemId === row.id
          ? pickWithUnit({ ...d, units: [...row.units] }, unitId)
          : d,
      ),
    )
    const size = row.units.find((u) => u.id === unitId)?.size ?? 1
    // A row that was checked in full stays checked in the other pack.
    if (row.checked >= row.giveNow) {
      setChecked((prev) => ({ ...prev, [row.id]: row.quantity * size }))
    }
  }

  const addDrafts = (added: readonly DrugDraft[]) => {
    let next = latestDrafts.current
    for (const drug of added) next = addPick(next, drug).picks
    changeDrafts(next)
  }

  const addToBill = async (added: readonly DrugDraft[]) => {
    await addBillItemsOp({
      hospitalCode,
      clinicId,
      staffId,
      deviceId,
      visitId,
      items: billItemsOf(added, null),
    })
    setJustAdded((prev) => new Set([...prev, ...added.map((d) => d.itemId)]))
    appFeedback.showToast({
      message: t('pharmacy:addDrugs.addedToast', { count: added.length }),
    })
  }

  const scanned = async (event: ScanEvent) => {
    if (isPopupOpen()) return
    if (!event.ok) {
      appFeedback.showScan({
        kind: 'bad',
        title: t('pharmacy:dispense.scanBadCode'),
      })
      return
    }
    const hit = await findProductUnitByBarcodeForStock(hospitalCode, event.code)
    if (!hit) {
      appFeedback.showScan({
        kind: 'bad',
        title: t('pharmacy:dispense.scanUnknown'),
      })
      setUnknownBarcode(event.code)
      return
    }
    const matching = rows.filter((r) => r.productId === hit.product.id)
    // The same drug can stand on two lines: fill the first one, then the next.
    const row =
      matching.find((r) => r.checked < r.giveNow && r.source === 'bill') ??
      matching.find((r) => r.source === 'draft') ??
      matching[0]
    if (!row) {
      const drug = staged
        ? draftFromProduct(hit.product, hit.units, hit.unit.id)
        : null
      if (!drug) {
        appFeedback.showScan({
          kind: 'bad',
          title: t('pharmacy:dispense.scanNotOnBill', {
            name: hit.product.name,
          }),
          subtitle: t('pharmacy:dispense.scanNotOnBillHint'),
        })
        return
      }
      const { picks, pick, raised } = addPick(latestDrafts.current, drug)
      changeDrafts(picks)
      setScanUsed(true)
      setChecked((prev) => ({
        ...prev,
        [pick.itemId]: (prev[pick.itemId] ?? 0) + Math.max(1, pick.unitSize),
      }))
      showScannedDraft(t, pick, raised)
      return
    }

    const batchNumber = event.batchNumber?.trim().toUpperCase()
    if (batchNumber) {
      const batch = (detail?.batchesByProduct.get(row.productId) ?? []).find(
        (b) =>
          !b.is_not_known &&
          (b.batch_number ?? '').trim().toUpperCase() === batchNumber,
      )
      if (batch?.expiry_date && batch.expiry_date < todayIso) {
        appFeedback.showScan({
          kind: 'bad',
          title: `${row.name} (${batchNumber}) — ${t('pharmacy:dispense.expiredTag')}`,
        })
        return
      }
      if (batch) {
        setBatches((prev) => ({ ...prev, [row.id]: batch.batch_id }))
      }
    }

    const draft = latestDrafts.current.find((d) => d.itemId === row.id)
    if (draft && row.checked >= row.giveNow) {
      const raised = { ...draft, quantity: draft.quantity + 1 }
      changeDrafts(
        latestDrafts.current.map((d) => (d.itemId === row.id ? raised : d)),
      )
      setChecked((prev) => ({ ...prev, [row.id]: smallestOfPick(raised) }))
      showScannedDraft(t, raised, true)
      return
    }
    setScanUsed(true)
    if (row.checked >= row.giveNow) {
      appFeedback.showScan({
        kind: 'warn',
        title: t('pharmacy:dispense.scanAlreadyComplete', { name: row.name }),
      })
      return
    }
    const step = Math.max(1, hit.unit.size)
    const next = Math.min(row.giveNow, row.checked + step)
    setChecked((prev) => ({ ...prev, [row.id]: next }))
    const packs = Math.ceil(row.giveNow / step)
    appFeedback.showScan({
      kind: 'ok',
      title:
        packs <= 1
          ? t('pharmacy:dispense.scanCheckedOne', { name: row.name })
          : t('pharmacy:dispense.scanCheckedMany', {
              name: row.name,
              done: Math.floor(next / step),
              total: packs,
            }),
    })
  }
  const scannedRef = useRef(scanned)
  useEffect(() => {
    scannedRef.current = scanned
  })
  useEffect(
    () =>
      registerScannerClaim({
        onScan: (event) => void scannedRef.current(event),
      }),
    [],
  )

  const giveOut = (patientName: string) =>
    void runLocked(async () => {
      if (blocked || giving.length === 0) return
      const typedAt =
        staged && givenAtTyped
          ? localHospitalDateTimeToIso(
              givenAtTyped.date,
              givenAtTyped.time,
              timeZone,
            )
          : null
      if (typedAt && Date.parse(typedAt) > Date.now() + 60_000) {
        setQuestion('none')
        setProblem(t('pharmacy:dispense.timeNotYet'))
        return
      }
      setProblem('')
      const givenAt = typedAt ?? new Date().toISOString()
      const items = billItemsOf(drafts, givenAt)
      await recordDispenseOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        clearDraftScreen: draftScreen,
        payload: {
          visit_id: visitId,
          given_at: givenAt,
          items,
          dispenses: giving.map((r) => ({
            id: crypto.randomUUID(),
            bill_item_id: r.id,
            quantity: r.giveNow,
            batches: r.stock.allocations
              .filter((a) => a.quantity > 0)
              .map((a) => ({
                batch_id: a.batch_id,
                movement_id: crypto.randomUUID(),
                quantity: a.quantity,
                is_not_known: a.is_not_known,
              })),
          })),
        },
      })
      const stillToGive = rows.reduce(
        (sum, r) => sum + Math.max(0, r.left - r.giveNow),
        0,
      )
      latestDrafts.current = []
      setDrafts([])
      setGiveNow({})
      setBatches({})
      setChecked({})
      setScanUsed(false)
      setGivenAtTyped(null)
      setQuestion('none')
      appFeedback.showToast({
        message:
          stillToGive > 0
            ? t('pharmacy:dispense.doneStillToGive', {
                name: patientName,
                count: stillToGive,
              })
            : t('pharmacy:dispense.doneToast', { name: patientName }),
      })
      if (stillToGive === 0 && !staged) onAllGiven()
    })

  /** Asks first when something was not scanned or the count is too low. */
  const pressGiveOut = (patientName: string) => {
    if (blocked || giving.length === 0 || submitting) return
    if (notScannedRows.length > 0) setQuestion('not_scanned')
    else if (shortRows.length > 0) setQuestion('count_lower')
    else giveOut(patientName)
  }

  return {
    detail,
    todayIso,
    isAdmitted,
    staged,
    money,
    status:
      visit &&
      waitingStatus(t, visit, {
        ...money,
        missingPrices: Boolean(
          detail?.items.some((d) => d.item.unit_price === null),
        ),
      }),
    payment,
    blocked,
    rows,
    drafts,
    draftTotal: picksTotal(drafts),
    giving,
    lowered,
    shortRows,
    notScannedRows,
    submitting,
    problem,
    question,
    setQuestion,
    unknownBarcode,
    setUnknownBarcode,
    givenAt: givenAtTyped ?? openedAt,
    setGivenAt: setGivenAtTyped,
    setQuantity,
    setUnit,
    setBatch: (row: DispenseRow, batchId: string) =>
      setBatches((prev) => ({ ...prev, [row.id]: batchId })),
    removeDraft: (id: string) =>
      changeDrafts(drafts.filter((d) => d.itemId !== id)),
    addDrafts,
    addToBill,
    giveOut,
    pressGiveOut,
  }
}

export type Dispense = ReturnType<typeof useDispense>
