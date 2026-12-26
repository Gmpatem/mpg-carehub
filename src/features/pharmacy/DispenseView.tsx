import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { RemoveRowButton } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel, type SidePanelFact } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import {
  UnknownBarcodeDialog,
  type UnknownBarcodeProductChoice,
} from '@/components/shared/UnknownBarcodeDialog'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalDayTick, useVisitBedStays } from '@/db/admission'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findProductUnitByBarcodeForStock,
  useDispenseDetail,
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import type { DispenseRecord, ProductUnitRecord } from '@/db/types'
import { TakeBackDialog } from '@/features/pharmacy/TakeBackDialog'
import {
  dateTimeInputPartsInTimeZone,
  formatDateTime,
  localHospitalDateTimeToIso,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeNotKnownBatchId,
  formatDispenseQuantityLabel,
  formatExpiryMonthYear,
  isExpirySoon,
  pickScannedProductUnit,
  resolveUnitSellingPrice,
  selectBatchesForOutflow,
} from '@/rules/stock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { isUnpaidWalkIn } from '@/rules/cashier'
import { ageFromBirthDate } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'
import { cancelBillItemOp } from '@/sync/cashierOps'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordDispenseOp, recordDispenseReturnOp } from '@/sync/stockApply'

interface PharmacyOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

interface AddedDrugDraft {
  itemId: string
  productId: string
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  unitPrice: number | null
  smallestUnitName?: string
  units?: ProductUnitRecord[]
  quantity: number
}

interface DispenseTableRow {
  id: string
  isNew: boolean
  productId: string
  name: string
  leftSmallest: number
  unitId?: string
  unitName: string
  unitSize: number
  unitPrice: number | null
  smallestUnitName: string
  draftQuantity?: number
  giveNow: number
  batchText: string
  expiryText: string
  noneInDate: boolean
  skippedExpired: boolean
  expiresSoon: boolean
  shortfall: number
  availableInDate: number
  checkedCount: number
  allocations: ReturnType<typeof selectBatchesForOutflow>['allocations']
}

export interface DispenseViewProps {
  visitIdOverride?: string
  embedded?: boolean
}

export function DispenseView({
  visitIdOverride,
  embedded = false,
}: DispenseViewProps = {}) {
  const params = useParams()
  const code = params.code ?? ''
  const visitId = visitIdOverride ?? params.visitId ?? ''
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const outletCtx = useOutletContext<PharmacyOutletContext | undefined>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const expiryWarningDays = clinic?.expiry_warning_days ?? 90
  const unpaidSetting = clinic?.unpaid_dispensing ?? 'warn'
  const todayIso = todayIsoDateInTimeZone(new Date(), timeZone)

  const [fallbackStaff, setFallbackStaff] = useState<{
    id: string
    name: string
    username: string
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
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaff?.id || ''
  const staffName = outletCtx?.activeStaffName || fallbackStaff?.name || 'Staff'
  const staffUsername =
    outletCtx?.activeStaffUsername || fallbackStaff?.username || 'staff'

  const [addedDrugs, setAddedDrugs] = useState<AddedDrugDraft[]>([])
  const addedProductIds = useMemo(
    () => addedDrugs.map((d) => d.productId),
    [addedDrugs],
  )
  const detail = useDispenseDetail(normalizedCode, visitId, addedProductIds)
  const bedData = useVisitBedStays(normalizedCode, visitId)
  const dayTick = useHospitalDayTick(timeZone)
  const draftScreen = `dispense:${visitId}`

  const [giveOverrides, setGiveOverrides] = useState<Record<string, number>>({})
  const [batchOverrides, setBatchOverrides] = useState<Record<string, string>>(
    {},
  )
  const [checkedCounts, setCheckedCounts] = useState<Record<string, number>>({})
  const [anyScanUsed, setAnyScanUsed] = useState(false)
  const [drugQuery, setDrugQuery] = useState('')
  const [givenDateOverride, setGivenDateOverride] = useState<string | null>(
    null,
  )
  const [givenTimeOverride, setGivenTimeOverride] = useState<string | null>(
    null,
  )
  const [countLowerOpen, setCountLowerOpen] = useState(false)
  const [notScannedOpen, setNotScannedOpen] = useState(false)
  const [returnTarget, setReturnTarget] = useState<DispenseRecord | null>(null)
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const [unknownSearch, setUnknownSearch] = useState('')
  const [cancelTarget, setCancelTarget] = useState<{
    id: string
    name: string
  } | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelError, setCancelError] = useState('')
  const syncSnap = useSyncSnapshot(normalizedCode)
  const staffRoles = outletCtx?.activeStaffRoles ?? []
  const canCancelOnDispense =
    staffRoles.length === 0 || roleAllowsAction(staffRoles, 'bill.cancel_item')
  const { submitting, runLocked } = useSubmitLock()

  const draftLoadedRef = useRef('')
  const newListLoadedRef = useRef(false)
  useEffect(() => {
    if (
      !staffId ||
      !visitId ||
      draftLoadedRef.current === `${staffId}:${visitId}`
    )
      return
    draftLoadedRef.current = `${staffId}:${visitId}`
    void readPersonDraft(normalizedCode, staffId, draftScreen).then((draft) => {
      if (draft && Array.isArray(draft.data.addedDrugs)) {
        setAddedDrugs(draft.data.addedDrugs as AddedDrugDraft[])
      }
    })
  }, [normalizedCode, staffId, visitId, draftScreen])

  useEffect(() => {
    if (newListLoadedRef.current) return
    const forwarded = (
      location.state as { newListItems?: AddedDrugDraft[] } | null
    )?.newListItems
    if (!forwarded || forwarded.length === 0) return
    newListLoadedRef.current = true
    setAddedDrugs((prev) => {
      const existing = new Set(prev.map((d) => d.itemId))
      return [...prev, ...forwarded.filter((f) => !existing.has(f.itemId))]
    })
  }, [location.state])

  const persistAddedDraft = useCallback(
    (next: AddedDrugDraft[]) => {
      if (!staffId || !visitId) return
      if (next.length === 0) {
        void clearPersonDraft(normalizedCode, staffId, draftScreen)
      } else {
        void savePersonDraft(normalizedCode, staffId, draftScreen, {
          addedDrugs: next,
        })
      }
    },
    [normalizedCode, staffId, visitId, draftScreen],
  )

  const defaultGivenParts = useMemo(
    () =>
      timeZone
        ? dateTimeInputPartsInTimeZone(new Date(), timeZone)
        : { date: '', time: '' },
    [timeZone],
  )
  const givenDate = givenDateOverride ?? defaultGivenParts.date
  const givenTime = givenTimeOverride ?? defaultGivenParts.time

  const { items: drugCatalog, resolvedQuery: drugResolvedQuery } =
    useProductCatalogSearch(normalizedCode, drugQuery, {
      limit: 12,
    })
  const { items: unknownCatalog } = useProductCatalogSearch(
    normalizedCode,
    unknownSearch,
    { limit: 10 },
  )

  const addNewDrugOption = useCallback(
    (
      opt: StockCatalogProductOption,
      opts?: { scannedUnitId?: string; fromScan?: boolean },
    ) => {
      const chosen = opts?.fromScan
        ? pickScannedProductUnit(opt.units, opts.scannedUnitId)
        : (opt.smallestUnit ?? opt.units[0])
      if (!chosen) return
      const label = [opt.product.name, opt.product.strength]
        .filter(Boolean)
        .join(' ')
      const sortedUnits = [...opt.units].sort((a, b) => a.size - b.size)
      const existing = addedDrugs.find((d) => d.productId === opt.product.id)
      const targetItemId = existing ? existing.itemId : crypto.randomUUID()
      const next = existing
        ? addedDrugs.map((d) =>
            d.itemId === existing.itemId
              ? { ...d, quantity: d.quantity + 1 }
              : d,
          )
        : [
            ...addedDrugs,
            {
              itemId: targetItemId,
              productId: opt.product.id,
              name: label,
              unitId: chosen.id,
              unitName: chosen.name,
              unitSize: chosen.size,
              unitPrice: resolveUnitSellingPrice(sortedUnits, chosen.id).price,
              smallestUnitName: opt.product.smallest_unit_name,
              units: sortedUnits,
              quantity: 1,
            },
          ]
      setAddedDrugs(next)
      persistAddedDraft(next)
      if (opts?.fromScan) {
        const scannedStep = Math.max(
          1,
          existing ? existing.unitSize : chosen.size,
        )
        setCheckedCounts((prev) => ({
          ...prev,
          [targetItemId]: (prev[targetItemId] ?? 0) + scannedStep,
        }))
        const toastTitle = existing
          ? t('pharmacy:newList.scanRaised', {
              name: label,
              qty: existing.quantity + 1,
            })
          : chosen.size === 1
            ? t('pharmacy:newList.scanAddedPiece', { name: label })
            : t('pharmacy:newList.scanAddedUnit', {
                name: `${label}, ${chosen.name}`,
              })
        appFeedback.showScan({ kind: 'ok', title: toastTitle })
      }
    },
    [addedDrugs, persistAddedDraft, t],
  )

  const visit = detail?.visit ?? null
  const isEmergency = Boolean(visit?.is_emergency)
  const isAdmitted = Boolean(visit?.admitted_at && !visit?.discharged_at)
  const canAddDrugs = isEmergency || isAdmitted

  const roomTotalAmount = useMemo(() => {
    void dayTick
    if (!visit?.admitted_at || !bedData || bedData.stays.length === 0) return 0
    const rule: RoomChargeRule =
      (visit.room_charge_rule as RoomChargeRule | null) ??
      (clinic?.room_charge_rule as RoomChargeRule | null) ??
      'per_night'
    return computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: visit.discharged_at ?? new Date().toISOString(),
      rule,
      timeZone,
      bedStays: bedData.stays.map((s) => ({
        ...s,
        room_name: bedData.roomNames.get(s.room_service_id) ?? '',
      })),
    }).totalAmount
  }, [visit, bedData, clinic?.room_charge_rule, timeZone, dayTick])

  const totalAmount = visit?.admitted_at
    ? computeBillTotalsWithRoom({
        savedTotal: detail?.totals?.total ?? 0,
        paid: detail?.totals?.paid ?? 0,
        draftTotal: 0,
        roomSoFarTotal: roomTotalAmount,
      }).total
    : (detail?.totals?.total ?? 0)
  const addedDraftTotal = addedDrugs.reduce(
    (sum, d) => sum + (d.unitPrice === null ? 0 : d.unitPrice * d.quantity),
    0,
  )
  const paidAmount = detail?.totals?.paid ?? 0
  const balanceAmount = totalAmount - paidAmount
  const isUnpaid = balanceAmount > 0
  const isWalkInUnpaid = Boolean(
    visit &&
    (isUnpaidWalkIn(visit, paidAmount) || (visit.is_walk_in && isUnpaid)),
  )
  const isWalkInBlockedOnline = isWalkInUnpaid && syncSnap.online
  const isWalkInWarnOffline = isWalkInUnpaid && !syncSnap.online
  const billHasNoPayments = (detail?.paymentCount ?? 0) === 0
  const isBlocked =
    isWalkInBlockedOnline ||
    (isUnpaid &&
      !isWalkInUnpaid &&
      !isEmergency &&
      !isAdmitted &&
      unpaidSetting === 'block')

  const rows = useMemo<DispenseTableRow[]>(() => {
    if (!detail || !clinicId) return []
    const out: DispenseTableRow[] = []

    for (const dItem of detail.items) {
      if (dItem.leftSmallest <= 0 || !dItem.item.product_id) continue
      const giveNow =
        giveOverrides[dItem.item.id] !== undefined
          ? Math.max(
              0,
              Math.min(dItem.leftSmallest, giveOverrides[dItem.item.id]),
            )
          : dItem.leftSmallest
      const candidates =
        detail.batchesByProduct.get(dItem.item.product_id) ?? []
      const pickedBatchId = batchOverrides[dItem.item.id]
      const sel = selectBatchesForOutflow(
        candidates,
        Math.max(1, giveNow),
        todayIso,
        computeNotKnownBatchId(clinicId, dItem.item.product_id),
      )
      // Item 14: if the pharmacist picked a specific unexpired batch, take from it first
      let effectiveAllocations = sel.allocations
      if (pickedBatchId) {
        const picked = candidates.find((b) => b.batch_id === pickedBatchId)
        if (
          picked &&
          !picked.is_not_known &&
          (!picked.expiry_date || picked.expiry_date >= todayIso)
        ) {
          const need = Math.max(1, giveNow)
          const takePicked = Math.min(Math.max(0, picked.quantity), need)
          const remainder = need - takePicked
          const nextAllocs = []
          if (takePicked > 0) {
            nextAllocs.push({
              batch_id: picked.batch_id,
              batch_number: picked.batch_number,
              expiry_date: picked.expiry_date,
              is_not_known: false,
              quantity: takePicked,
            })
          }
          if (remainder > 0) {
            const others = candidates.filter(
              (b) => b.batch_id !== pickedBatchId,
            )
            const restSel = selectBatchesForOutflow(
              others,
              remainder,
              todayIso,
              computeNotKnownBatchId(clinicId, dItem.item.product_id),
            )
            nextAllocs.push(...restSel.allocations)
          }
          if (nextAllocs.length > 0) {
            effectiveAllocations = nextAllocs
          }
        }
      }
      const firstAlloc = effectiveAllocations[0]
      const batchText =
        sel.noneInDate && !pickedBatchId
          ? t('pharmacy:dispense.noneInDate')
          : effectiveAllocations
              .map((a) =>
                a.is_not_known
                  ? t('pharmacy:dispense.notKnown')
                  : a.batch_number || '—',
              )
              .join(', ')
      const expiryText =
        firstAlloc && !firstAlloc.is_not_known
          ? formatExpiryMonthYear(firstAlloc.expiry_date)
          : ''
      const expSoon = Boolean(
        firstAlloc?.expiry_date &&
        isExpirySoon(firstAlloc.expiry_date, todayIso, expiryWarningDays),
      )

      out.push({
        id: dItem.item.id,
        isNew: false,
        productId: dItem.item.product_id,
        name: dItem.item.name,
        leftSmallest: dItem.leftSmallest,
        unitName: dItem.item.unit_name,
        unitSize: dItem.item.unit_size,
        unitPrice: dItem.item.unit_price,
        smallestUnitName:
          dItem.product?.smallest_unit_name ?? dItem.item.unit_name,
        giveNow,
        batchText,
        expiryText,
        noneInDate: sel.noneInDate,
        skippedExpired: sel.skippedExpired,
        expiresSoon: expSoon,
        shortfall: giveNow > 0 ? sel.shortfall : 0,
        availableInDate: sel.availableInDate,
        checkedCount: checkedCounts[dItem.item.id] ?? 0,
        allocations: effectiveAllocations,
      })
    }

    for (const draft of addedDrugs) {
      const candidates = detail.batchesByProduct.get(draft.productId) ?? []
      const smallestQty = draft.quantity * Math.max(1, draft.unitSize)
      const sel = selectBatchesForOutflow(
        candidates,
        smallestQty,
        todayIso,
        computeNotKnownBatchId(clinicId, draft.productId),
      )
      const pickedDraftBatchId = batchOverrides[draft.itemId]
      let effectiveAllocations = sel.allocations
      if (pickedDraftBatchId) {
        const picked = candidates.find((b) => b.batch_id === pickedDraftBatchId)
        if (
          picked &&
          !picked.is_not_known &&
          (!picked.expiry_date || picked.expiry_date >= todayIso)
        ) {
          const takePicked = Math.min(Math.max(0, picked.quantity), smallestQty)
          const remainder = smallestQty - takePicked
          const nextAllocs = []
          if (takePicked > 0) {
            nextAllocs.push({
              batch_id: picked.batch_id,
              batch_number: picked.batch_number,
              expiry_date: picked.expiry_date,
              is_not_known: false,
              quantity: takePicked,
            })
          }
          if (remainder > 0) {
            const others = candidates.filter(
              (b) => b.batch_id !== pickedDraftBatchId,
            )
            const restSel = selectBatchesForOutflow(
              others,
              remainder,
              todayIso,
              computeNotKnownBatchId(clinicId, draft.productId),
            )
            nextAllocs.push(...restSel.allocations)
          }
          if (nextAllocs.length > 0) effectiveAllocations = nextAllocs
        }
      }
      const firstAlloc = effectiveAllocations[0]
      out.push({
        id: draft.itemId,
        isNew: true,
        productId: draft.productId,
        name: draft.name,
        leftSmallest: smallestQty,
        unitId: draft.unitId,
        unitName: draft.unitName,
        unitSize: draft.unitSize,
        unitPrice: draft.unitPrice,
        smallestUnitName: draft.smallestUnitName ?? draft.unitName,
        draftQuantity: draft.quantity,
        giveNow: smallestQty,
        batchText: sel.noneInDate
          ? t('pharmacy:dispense.noneInDate')
          : effectiveAllocations
              .map((a) =>
                a.is_not_known
                  ? t('pharmacy:dispense.notKnown')
                  : a.batch_number || '—',
              )
              .join(', '),
        expiryText:
          firstAlloc && !firstAlloc.is_not_known
            ? formatExpiryMonthYear(firstAlloc.expiry_date)
            : '',
        noneInDate: sel.noneInDate,
        skippedExpired: sel.skippedExpired,
        expiresSoon: Boolean(
          firstAlloc?.expiry_date &&
          isExpirySoon(firstAlloc.expiry_date, todayIso, expiryWarningDays),
        ),
        shortfall: sel.shortfall,
        availableInDate: sel.availableInDate,
        checkedCount: checkedCounts[draft.itemId] ?? 0,
        allocations: effectiveAllocations,
      })
    }

    return out
  }, [
    detail,
    clinicId,
    giveOverrides,
    batchOverrides,
    addedDrugs,
    checkedCounts,
    todayIso,
    expiryWarningDays,
    t,
  ])

  const activeRowsToGive = rows.filter((r) => r.giveNow > 0)
  const loweredAny = rows.some((r) => !r.isNew && r.giveNow < r.leftSmallest)
  const shortRows = activeRowsToGive.filter((r) => r.shortfall > 0)
  const notScannedRows = anyScanUsed
    ? activeRowsToGive.filter((r) => r.checkedCount < r.giveNow)
    : []

  // Keep latest scan handler values via ref-free deps
  useEffect(() => {
    if (!clinicId || !detail) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) {
          appFeedback.showScan({
            kind: 'bad',
            title: t('pharmacy:dispense.scanBadCode'),
          })
          return
        }
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              appFeedback.showScan({
                kind: 'bad',
                title: t('pharmacy:dispense.scanUnknown'),
              })
              setUnknownBarcode(event.code)
              setUnknownSearch('')
              return
            }
            const matchingRow = rows.find((r) => r.productId === hit.product.id)
            if (matchingRow) {
              // Item 15: GS1 square code selects its batch if known in pharmacy; expired batch refuses with red scan result
              if (event.batchNumber) {
                const targetBatchNum = event.batchNumber.trim().toUpperCase()
                const candidates =
                  detail.batchesByProduct.get(matchingRow.productId) ?? []
                const foundBatch = candidates.find(
                  (b) =>
                    !b.is_not_known &&
                    (b.batch_number ?? '').trim().toUpperCase() ===
                      targetBatchNum,
                )
                if (foundBatch) {
                  if (
                    foundBatch.expiry_date &&
                    foundBatch.expiry_date < todayIso
                  ) {
                    appFeedback.showScan({
                      kind: 'bad',
                      title: `${matchingRow.name} (${targetBatchNum}) — ${t('pharmacy:dispense.expiredTag')}`,
                    })
                    return
                  }
                  setBatchOverrides((prev) => ({
                    ...prev,
                    [matchingRow.id]: foundBatch.batch_id,
                  }))
                }
              }
              // Item 17: On a new draft row, scanning again adds 1 more instead of "Already complete".
              if (matchingRow.isNew) {
                const draftRow = addedDrugs.find(
                  (d) => d.itemId === matchingRow.id,
                )
                if (draftRow) {
                  const nextQty = draftRow.quantity + 1
                  const nextDrafts = addedDrugs.map((d) =>
                    d.itemId === draftRow.itemId
                      ? { ...d, quantity: nextQty }
                      : d,
                  )
                  setAddedDrugs(nextDrafts)
                  persistAddedDraft(nextDrafts)
                  setCheckedCounts((prev) => ({
                    ...prev,
                    [draftRow.itemId]: nextQty * Math.max(1, draftRow.unitSize),
                  }))
                  appFeedback.showScan({
                    kind: 'ok',
                    title: t('pharmacy:newList.scanRaised', {
                      name: matchingRow.name,
                      qty: nextQty,
                    }),
                  })
                  return
                }
              }
              setAnyScanUsed(true)
              const step = Math.max(1, hit.unit.size)
              const current = checkedCounts[matchingRow.id] ?? 0
              if (current >= matchingRow.giveNow) {
                appFeedback.showScan({
                  kind: 'warn',
                  title: t('pharmacy:dispense.scanAlreadyComplete', {
                    name: matchingRow.name,
                  }),
                })
                return
              }
              const next = Math.min(matchingRow.giveNow, current + step)
              setCheckedCounts((prev) => ({ ...prev, [matchingRow.id]: next }))
              const donePacks = Math.floor(next / step)
              const totalPacks = Math.ceil(matchingRow.giveNow / step)
              appFeedback.showScan({
                kind: 'ok',
                title:
                  totalPacks <= 1
                    ? t('pharmacy:dispense.scanCheckedOne', {
                        name: matchingRow.name,
                      })
                    : t('pharmacy:dispense.scanCheckedMany', {
                        name: matchingRow.name,
                        done: donePacks,
                        total: totalPacks,
                      }),
              })
              return
            }
            if (canAddDrugs) {
              setAnyScanUsed(true)
              const sortedUnits = [...hit.units].sort((a, b) => a.size - b.size)
              addNewDrugOption(
                {
                  product: hit.product,
                  units: sortedUnits,
                  smallestUnit:
                    sortedUnits.find((u) => u.size === 1) ?? sortedUnits[0],
                  storeQty: 0,
                  pharmacyQty: 0,
                  packSize: sortedUnits.reduce(
                    (m, u) => Math.max(m, u.size),
                    1,
                  ),
                  pharmacyBatches: [],
                },
                { scannedUnitId: hit.unit.id, fromScan: true },
              )
              return
            }
            appFeedback.showScan({
              kind: 'bad',
              title: t('pharmacy:dispense.scanNotOnBill', {
                name: hit.product.name,
              }),
              subtitle: t('pharmacy:dispense.scanNotOnBillHint'),
            })
          },
        )
      },
    })
  }, [
    clinicId,
    detail,
    normalizedCode,
    rows,
    checkedCounts,
    canAddDrugs,
    addNewDrugOption,
    t,
  ])

  const executeDispense = useCallback(() => {
    if (!clinicId || !detail || activeRowsToGive.length === 0 || isBlocked)
      return
    void runLocked(async () => {
      const userEditedGivenAt =
        givenDateOverride !== null || givenTimeOverride !== null
      const givenAtIso =
        canAddDrugs && userEditedGivenAt && givenDate && givenTime
          ? (localHospitalDateTimeToIso(givenDate, givenTime, timeZone) ??
            new Date().toISOString())
          : new Date().toISOString()

      const newItemsPayload = addedDrugs.map((d) => ({
        id: d.itemId,
        kind: 'product' as const,
        service_id: null,
        product_id: d.productId,
        name: d.name,
        unit_name: d.unitName,
        unit_size: d.unitSize,
        quantity: d.quantity,
        unit_price: d.unitPrice,
        amount: d.unitPrice === null ? null : d.unitPrice * d.quantity,
        given_at: givenAtIso,
      }))

      const dispensesPayload = activeRowsToGive.map((r) => ({
        id: crypto.randomUUID(),
        bill_item_id: r.id,
        quantity: r.giveNow,
        batches: r.allocations
          .filter((a) => a.quantity > 0)
          .map((a) => ({
            batch_id: a.batch_id,
            movement_id: crypto.randomUUID(),
            quantity: a.quantity,
            is_not_known: a.is_not_known,
          })),
      }))

      await recordDispenseOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        clearDraftScreen: draftScreen,
        payload: {
          visit_id: visitId,
          given_at: givenAtIso,
          items: newItemsPayload,
          dispenses: dispensesPayload,
        },
      })

      const remainingAfter = rows
        .filter((r) => !r.isNew)
        .reduce((sum, r) => sum + Math.max(0, r.leftSmallest - r.giveNow), 0)

      setAddedDrugs([])
      setGiveOverrides({})
      setCheckedCounts({})
      setAnyScanUsed(false)
      setCountLowerOpen(false)
      setNotScannedOpen(false)

      const patientName = detail.patient?.is_unknown_patient
        ? t('pharmacy:unknownPatient')
        : detail.patient?.full_name ||
          detail.visit.buyer_name ||
          detail.visit.visit_number

      appFeedback.showToast({
        message:
          remainingAfter > 0
            ? t('pharmacy:dispense.doneStillToGive', {
                name: patientName,
                count: remainingAfter,
              })
            : t('pharmacy:dispense.doneToast', { name: patientName }),
      })
      if (remainingAfter === 0 && !canAddDrugs) {
        navigate(hospitalPath(normalizedCode, 'pharmacy'))
      }
    })
  }, [
    clinicId,
    detail,
    activeRowsToGive,
    isBlocked,
    runLocked,
    canAddDrugs,
    givenDateOverride,
    givenTimeOverride,
    givenDate,
    givenTime,
    timeZone,
    addedDrugs,
    normalizedCode,
    staffId,
    outletCtx?.activeDeviceId,
    draftScreen,
    visitId,
    rows,
    t,
    navigate,
  ])

  const handlePressDispense = useCallback(() => {
    if (isBlocked || activeRowsToGive.length === 0 || submitting) return
    if (notScannedRows.length > 0) {
      setNotScannedOpen(true)
      return
    }
    if (shortRows.length > 0) {
      setCountLowerOpen(true)
      return
    }
    executeDispense()
  }, [
    isBlocked,
    activeRowsToGive.length,
    submitting,
    notScannedRows.length,
    shortRows.length,
    executeDispense,
  ])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !countLowerOpen &&
        !notScannedOpen &&
        !returnTarget &&
        !unknownBarcode
      ) {
        navigate(hospitalPath(normalizedCode, 'pharmacy'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    countLowerOpen,
    notScannedOpen,
    returnTarget,
    unknownBarcode,
    navigate,
    normalizedCode,
  ])

  const columns = useMemo<readonly DataTableColumn<DispenseTableRow>[]>(
    () => [
      {
        key: 'drug',
        header: t('pharmacy:dispense.columns.drug'),
        render: (row) => (
          <div className="flex max-w-44 min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <BodyText weight="semibold">{row.name}</BodyText>
              {row.isNew ? (
                <Status tone="info" label={t('pharmacy:dispense.newBadge')} />
              ) : null}
              {anyScanUsed && row.checkedCount >= row.giveNow ? (
                <Status tone="ok" label={t('pharmacy:dispense.complete')} />
              ) : anyScanUsed && row.checkedCount > 0 ? (
                <Status
                  tone="info"
                  label={t('pharmacy:dispense.checkedOf', {
                    done: row.checkedCount,
                    total: row.giveNow,
                  })}
                />
              ) : null}
            </div>
            {row.isNew ? (
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const unitOptions =
                    detail?.unitsByProduct.get(row.productId) ??
                    addedDrugs.find((d) => d.itemId === row.id)?.units ??
                    []
                  if (unitOptions.length <= 1) {
                    return <HelpText>{row.unitName}</HelpText>
                  }
                  const activeUnitId =
                    row.unitId ??
                    unitOptions.find(
                      (u) => u.name === row.unitName && u.size === row.unitSize,
                    )?.id ??
                    unitOptions[0].id
                  return (
                    <Select
                      value={activeUnitId}
                      onValueChange={(nextUnitId) => {
                        const unit = unitOptions.find(
                          (u) => u.id === nextUnitId,
                        )
                        if (!unit) return
                        const curDraft = addedDrugs.find(
                          (d) => d.itemId === row.id,
                        )
                        setAddedDrugs((prev) => {
                          const updated = prev.map((d) =>
                            d.itemId === row.id
                              ? {
                                  ...d,
                                  unitId: unit.id,
                                  unitName: unit.name,
                                  unitSize: unit.size,
                                  unitPrice: resolveUnitSellingPrice(
                                    d.units ?? [],
                                    unit.id,
                                  ).price,
                                }
                              : d,
                          )
                          persistAddedDraft(updated)
                          return updated
                        })
                        if (
                          curDraft &&
                          (checkedCounts[row.id] ?? 0) >=
                            curDraft.quantity * Math.max(1, curDraft.unitSize)
                        ) {
                          setCheckedCounts((prev) => ({
                            ...prev,
                            [row.id]:
                              curDraft.quantity * Math.max(1, unit.size),
                          }))
                        }
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className="max-w-32 [&>span]:truncate"
                        aria-label={`${row.name} ${t('pharmacy:newList.columns.unit')}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {unitOptions.map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {u.size > 1 &&
                            !new RegExp(`\\b${u.size}\\b`).test(u.name)
                              ? `${u.name} (${u.size})`
                              : u.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )
                })()}
                {row.unitPrice === null ? (
                  <Status
                    tone="warn"
                    label={t('pharmacy:newList.priceNeeded')}
                  />
                ) : (
                  <HelpText>
                    <Money
                      amount={row.unitPrice * (row.draftQuantity ?? 1)}
                      currency={currency}
                      locale={lang}
                    />
                  </HelpText>
                )}
              </div>
            ) : row.unitPrice === null ? (
              <Status tone="warn" label={t('pharmacy:newList.priceNeeded')} />
            ) : null}
            {row.skippedExpired ? (
              <ToneText tone="warn">
                {t('pharmacy:dispense.expiredLeftOut')}
              </ToneText>
            ) : row.expiresSoon ? (
              <ToneText tone="warn">
                {t('pharmacy:dispense.expiresSoon')}
              </ToneText>
            ) : null}
          </div>
        ),
      },
      {
        key: 'left',
        header: t('pharmacy:dispense.columns.leftToGive'),
        align: 'right',
        render: (row) =>
          row.isNew ? (
            <HelpText>{t('pharmacy:dispense.newBadge')}</HelpText>
          ) : (
            <BodyText numeric>
              {formatDispenseQuantityLabel(
                row.leftSmallest,
                row.unitName,
                row.unitSize,
                row.smallestUnitName,
              )}
            </BodyText>
          ),
      },
      {
        key: 'batch',
        header: t('pharmacy:dispense.columns.batch'),
        render: (row) => {
          const candidates = detail?.batchesByProduct.get(row.productId) ?? []
          const selectableBatches = candidates.filter(
            (b) =>
              !b.is_not_known &&
              (b.quantity > 0 || b.batch_id === batchOverrides[row.id]),
          )
          if (selectableBatches.length === 0) {
            return row.noneInDate ? (
              <Status tone="bad" label={t('pharmacy:dispense.noneInDate')} />
            ) : (
              <BodyText tone="quiet" numeric>
                {row.batchText}
              </BodyText>
            )
          }
          const currentValue =
            batchOverrides[row.id] ?? row.allocations[0]?.batch_id ?? ''
          return (
            <Select
              value={currentValue}
              onValueChange={(nextBatchId) => {
                setBatchOverrides((prev) => ({
                  ...prev,
                  [row.id]: nextBatchId,
                }))
              }}
            >
              <SelectTrigger
                size="sm"
                className="max-w-40 [&>span]:truncate"
                aria-label={`${row.name} ${t('pharmacy:dispense.columns.batch')}`}
              >
                <SelectValue placeholder={row.batchText} />
              </SelectTrigger>
              <SelectContent>
                {selectableBatches.map((b) => {
                  const expired = Boolean(
                    b.expiry_date && b.expiry_date < todayIso,
                  )
                  const expLabel = b.expiry_date
                    ? formatExpiryMonthYear(b.expiry_date)
                    : ''
                  const labelParts = [
                    b.batch_number || t('pharmacy:dispense.notKnown'),
                    expLabel,
                    t('pharmacy:dispense.leftPieces', { count: b.quantity }),
                    expired ? `(${t('pharmacy:dispense.expiredTag')})` : '',
                  ].filter(Boolean)
                  return (
                    <SelectItem
                      key={b.batch_id}
                      value={b.batch_id}
                      disabled={expired}
                    >
                      {labelParts.join(' · ')}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          )
        },
      },
      {
        key: 'expiry',
        header: t('pharmacy:dispense.columns.expiry'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {row.expiryText}
          </BodyText>
        ),
      },
      {
        key: 'giveNow',
        header: t('pharmacy:dispense.columns.giveNow'),
        align: 'right',
        render: (row) => (
          <div className="flex shrink-0 items-center justify-end gap-1">
            <div className="flex flex-col items-end gap-0.5">
              <Quantity
                value={
                  row.isNew
                    ? (row.draftQuantity ??
                      Math.max(
                        1,
                        Math.round(row.giveNow / Math.max(1, row.unitSize)),
                      ))
                    : row.giveNow
                }
                min={row.isNew ? 1 : 0}
                decreaseLabel="−"
                increaseLabel="+"
                inputLabel={t('pharmacy:dispense.columns.giveNow')}
                onChange={(next) => {
                  if (row.isNew) {
                    setAddedDrugs((prev) => {
                      const updated = prev.map((d) =>
                        d.itemId === row.id ? { ...d, quantity: next } : d,
                      )
                      persistAddedDraft(updated)
                      return updated
                    })
                  } else {
                    setGiveOverrides((prev) => ({
                      ...prev,
                      [row.id]: Math.min(row.leftSmallest, next),
                    }))
                  }
                }}
              />
              <HelpText>
                {row.isNew ? row.unitName : row.smallestUnitName}
              </HelpText>
            </div>
            {row.isNew ? (
              <RemoveRowButton
                ariaLabel={t('common:actions.cancel')}
                onClick={() => {
                  setAddedDrugs((prev) => {
                    const updated = prev.filter((d) => d.itemId !== row.id)
                    persistAddedDraft(updated)
                    return updated
                  })
                }}
              />
            ) : canCancelOnDispense &&
              billHasNoPayments &&
              detail?.items.find((d) => d.item.id === row.id)
                ?.dispensedSmallest === 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCancelReason('')
                  setCancelError('')
                  setCancelTarget({ id: row.id, name: row.name })
                }}
              >
                {t('pharmacy:newList.cancelItem')}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [
      t,
      anyScanUsed,
      persistAddedDraft,
      detail?.batchesByProduct,
      detail?.items,
      detail?.unitsByProduct,
      addedDrugs,
      batchOverrides,
      checkedCounts,
      todayIso,
      canCancelOnDispense,
      billHasNoPayments,
      currency,
      lang,
    ],
  )

  const givenOutRows = useMemo(() => {
    if (!detail) return []
    const returnsByItem = new Map<string, number>()
    for (const d of detail.dispenses) {
      if (d.kind === 'return') {
        returnsByItem.set(
          d.bill_item_id,
          (returnsByItem.get(d.bill_item_id) ?? 0) + d.quantity,
        )
      }
    }
    const itemNameById = new Map(
      detail.items.map((it) => [it.item.id, it.item.name]),
    )
    const itemUnitById = new Map(
      detail.items.map((it) => [
        it.item.id,
        {
          name: it.item.unit_name,
          size: it.item.unit_size,
          smallestName: it.product?.smallest_unit_name ?? it.item.unit_name,
        },
      ]),
    )
    const totalDispByItem = new Map<string, number>()
    for (const d of detail.dispenses) {
      if (d.kind === 'dispense') {
        totalDispByItem.set(
          d.bill_item_id,
          (totalDispByItem.get(d.bill_item_id) ?? 0) + d.quantity,
        )
      }
    }
    return detail.dispenses
      .filter((d) => d.kind === 'dispense')
      .map((d) => {
        const retForItem = returnsByItem.get(d.bill_item_id) ?? 0
        const maxReturn = Math.max(
          0,
          Math.min(
            d.quantity,
            (totalDispByItem.get(d.bill_item_id) ?? 0) - retForItem,
          ),
        )
        const u = itemUnitById.get(d.bill_item_id)
        const movs = detail.movsByDispense.get(d.id) ?? []
        const firstBatchId = movs.find((m) => m.kind === 'dispense')?.batch_id
        const batchRec = firstBatchId
          ? detail.batchById.get(firstBatchId)
          : null
        return {
          id: d.id,
          dispense: d,
          drugName: itemNameById.get(d.bill_item_id) ?? '—',
          qtyLabel: u
            ? formatDispenseQuantityLabel(
                d.quantity,
                u.name,
                u.size,
                u.smallestName,
              )
            : String(d.quantity),
          returnedForItem: retForItem,
          maxReturn,
          byName: detail.staffNames[d.created_by] ?? '—',
          batchLabel: batchRec?.is_not_known
            ? t('pharmacy:dispense.notKnown')
            : batchRec?.batch_number || '—',
        }
      })
  }, [detail, t])

  const givenOutColumns = useMemo<
    readonly DataTableColumn<(typeof givenOutRows)[number]>[]
  >(
    () => [
      {
        key: 'drug',
        header: t('pharmacy:dispense.columns.drug'),
        render: (row) => (
          <div className="flex max-w-44 min-w-0 flex-col gap-0.5">
            <BodyText weight="semibold">{row.drugName}</BodyText>
            {row.returnedForItem > 0 ? (
              <HelpText>
                {t('pharmacy:dispense.cameBack', {
                  count: row.returnedForItem,
                })}
              </HelpText>
            ) : null}
          </div>
        ),
      },
      {
        key: 'qty',
        header: t('pharmacy:returnDialog.givenOut'),
        align: 'right',
        render: (row) => <BodyText numeric>{row.qtyLabel}</BodyText>,
      },
      {
        key: 'givenAt',
        header: t('pharmacy:dispense.givenAtDate'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {formatDateTime(row.dispense.given_at, lang, timeZone)}
          </BodyText>
        ),
      },
      {
        key: 'by',
        header: t('pharmacy:byColumn'),
        hideOnCompact: true,
        render: (row) => <BodyText tone="quiet">{row.byName}</BodyText>,
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) =>
          row.maxReturn > 0 ? (
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => setReturnTarget(row.dispense)}
            >
              {t('pharmacy:dispense.takeBack')}
            </Button>
          ) : null,
      },
    ],
    [t, lang, timeZone],
  )

  const drugSearchResults = useMemo<SearchBoxResult[]>(
    () =>
      drugCatalog.map((opt) => ({
        id: opt.product.id,
        name: [opt.product.name, opt.product.strength]
          .filter(Boolean)
          .join(' '),
        meta: `${opt.pharmacyQty} ${opt.smallestUnit?.name ?? opt.product.smallest_unit_name}`,
      })),
    [drugCatalog],
  )

  const unknownBarcodeProducts = useMemo<UnknownBarcodeProductChoice[]>(
    () =>
      unknownCatalog.map((opt) => ({
        id: opt.product.id,
        name: [opt.product.name, opt.product.strength]
          .filter(Boolean)
          .join(' '),
        meta: opt.product.category,
        units: opt.units.map((u) => ({
          id: u.id,
          label: u.size > 1 ? `${u.name} (${u.size})` : u.name,
        })),
      })),
    [unknownCatalog],
  )

  if (!detail || !clinic) {
    return detail === null ? (
      <LoadingRows rows={6} />
    ) : (
      <WorkPage
        title={t('pharmacy:dispense.billNotFound')}
        panel={
          <SidePanel
            title={t('pharmacy:title')}
            actions={
              <Button
                type="button"
                variant="other"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'pharmacy'))
                }
              >
                {t('pharmacy:dispense.backToList')}
              </Button>
            }
          />
        }
      >
        <EmptyState
          title={t('pharmacy:dispense.billNotFound')}
          body={t('pharmacy:emptyBody')}
        />
      </WorkPage>
    )
  }

  const patientTitle = detail.visit.is_walk_in
    ? detail.visit.buyer_name || t('pharmacy:walkIn')
    : detail.patient?.is_unknown_patient
      ? t('pharmacy:unknownPatient')
      : detail.patient?.full_name || detail.visit.visit_number

  const liveBalance = balanceAmount + addedDraftTotal
  const hasAnyDrugsOnBill = rows.length > 0 || givenOutRows.length > 0
  const hasUnpricedRow =
    addedDrugs.some((d) => d.unitPrice === null) ||
    (detail?.items.some((d) => d.item.unit_price === null) ?? false)
  const payTone =
    liveBalance < 0
      ? 'info'
      : liveBalance === 0
        ? hasUnpricedRow
          ? 'warn'
          : 'ok'
        : paidAmount > 0
          ? 'warn'
          : 'bad'
  const payLabel =
    liveBalance < 0
      ? t('pharmacy:status.credit')
      : liveBalance === 0
        ? hasUnpricedRow
          ? t('pharmacy:newList.priceNeeded')
          : t('pharmacy:status.paid')
        : paidAmount > 0
          ? t('pharmacy:status.part_paid')
          : isWalkInUnpaid
            ? t('pharmacy:dispense.waitingForPayment')
            : t('pharmacy:status.unpaid')

  const facts: SidePanelFact[] = [
    {
      label: t('pharmacy:dispense.total'),
      value: (
        <Money
          amount={totalAmount + addedDraftTotal}
          currency={currency}
          locale={lang}
        />
      ),
    },
    {
      label: t('pharmacy:dispense.paid'),
      value: <Money amount={paidAmount} currency={currency} locale={lang} />,
    },
  ]

  const primaryButtonLabel =
    addedDrugs.length > 0
      ? t('pharmacy:dispense.saveAndGiveOut')
      : loweredAny
        ? t('pharmacy:dispense.dispense')
        : t('pharmacy:dispense.dispenseAll')

  const returnTargetInfo = returnTarget
    ? (givenOutRows.find((r) => r.id === returnTarget.id) ?? null)
    : null

  return (
    <>
      <WorkPage
        title={patientTitle}
        subtitle={
          <div className="flex flex-wrap items-center gap-2">
            {detail.patient?.patient_number ? (
              <span>{detail.patient.patient_number}</span>
            ) : null}
            {detail.patient && !detail.patient.is_unknown_patient
              ? (() => {
                  const age = ageFromBirthDate(
                    detail.patient.birth_date,
                    new Date(),
                    timeZone,
                  )
                  const sexLabel =
                    detail.patient.sex === 'female'
                      ? t('pharmacy:emergencyDialog.sexFemale')
                      : detail.patient.sex === 'male'
                        ? t('pharmacy:emergencyDialog.sexMale')
                        : null
                  const ageLabel = age
                    ? age.unit === 'years'
                      ? `${age.value} ${t('pharmacy:dispense.yearsShort')}`
                      : `${age.value} ${t('pharmacy:dispense.monthsShort')}`
                    : null
                  const txt = [sexLabel, ageLabel].filter(Boolean).join(', ')
                  return txt ? <span>{txt}</span> : null
                })()
              : null}
            {detail.patient?.phone ? <span>{detail.patient.phone}</span> : null}
            <span>
              {t('pharmacy:dispense.billLabel', {
                number: detail.visit.visit_number,
              })}
            </span>
            {isEmergency ? (
              <Status tone="bad" label={t('pharmacy:status.emergency')} />
            ) : null}
            {isAdmitted ? (
              <Status
                tone="info"
                label={[
                  t('pharmacy:status.admitted'),
                  detail.activeBed?.room_name,
                  detail.activeBed?.bed_label,
                ]
                  .filter(Boolean)
                  .join(', ')}
              />
            ) : null}
          </div>
        }
        notice={
          isWalkInBlockedOnline ? (
            <Notice tone="bad" title={t('pharmacy:newList.walkInBlocked')} />
          ) : isWalkInWarnOffline ? (
            <Notice
              tone="warn"
              title={t('pharmacy:newList.walkInOfflineWarn')}
            />
          ) : isBlocked ? (
            <Notice tone="bad" title={t('pharmacy:dispense.unpaidBlock')} />
          ) : isUnpaid && !isEmergency && !isAdmitted ? (
            <Notice tone="warn" title={t('pharmacy:dispense.unpaidWarn')} />
          ) : undefined
        }
        controls={
          canAddDrugs ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field
                label={t('pharmacy:dispense.givenAtDate')}
                type="date"
                value={givenDate}
                onChange={setGivenDateOverride}
              />
              <Field
                label={t('pharmacy:dispense.givenAtTime')}
                type="time"
                value={givenTime}
                onChange={setGivenTimeOverride}
              />
              <SearchBox
                label={t('pharmacy:dispense.addDrugLabel')}
                visibleLabel
                placeholder={t('pharmacy:dispense.addDrugPlaceholder')}
                value={drugQuery}
                onChange={setDrugQuery}
                results={drugSearchResults}
                resultsQuery={drugResolvedQuery}
                onSelect={(res) => {
                  const found = drugCatalog.find((c) => c.product.id === res.id)
                  if (found) addNewDrugOption(found)
                }}
                emptyText={t('pharmacy:emptyTitle')}
                autoFocus={false}
              />
            </div>
          ) : undefined
        }
        panel={
          <SidePanel
            title={t('pharmacy:dispense.paymentHeading')}
            status={
              hasAnyDrugsOnBill
                ? {
                    tone: payTone,
                    label: payLabel,
                  }
                : undefined
            }
            facts={facts}
            amountLabel={t('pharmacy:dispense.balanceToPay')}
            amountValue={
              <Money
                amount={Math.max(0, balanceAmount + addedDraftTotal)}
                currency={currency}
                locale={lang}
                showCurrency
                size="balance"
              />
            }
            actions={
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  shortcut={
                    !isBlocked && activeRowsToGive.length > 0
                      ? 'Enter'
                      : undefined
                  }
                  disabled={
                    submitting || isBlocked || activeRowsToGive.length === 0
                  }
                  onClick={handlePressDispense}
                >
                  {primaryButtonLabel}
                </Button>
                {!embedded ? (
                  <Button
                    type="button"
                    variant="other"
                    shortcut="Esc"
                    onClick={() =>
                      navigate(hospitalPath(normalizedCode, 'pharmacy'))
                    }
                  >
                    {t('pharmacy:dispense.backToList')}
                  </Button>
                ) : null}
              </div>
            }
          >
            {isEmergency || isAdmitted ? (
              <HelpText>{t('pharmacy:dispense.careFirst')}</HelpText>
            ) : null}
          </SidePanel>
        }
      >
        <div className="flex flex-col gap-4">
          {rows.length > 0 ? (
            <SectionCard>
              <DataTable
                compact
                columns={columns}
                rows={rows}
                empty={
                  <BodyText>{t('pharmacy:dispense.everythingGiven')}</BodyText>
                }
              />
            </SectionCard>
          ) : (
            <SectionCard>
              <EmptyState
                title={
                  hasAnyDrugsOnBill
                    ? t('pharmacy:dispense.everythingGiven')
                    : t('pharmacy:dispense.noDrugsYet')
                }
                body={
                  hasAnyDrugsOnBill
                    ? t('pharmacy:emptyBody')
                    : t('pharmacy:dispense.noDrugsYetBody')
                }
              />
            </SectionCard>
          )}

          {givenOutRows.length > 0 ? (
            <SectionCard title={t('pharmacy:dispense.givenOutHeading')}>
              <DataTable
                columns={givenOutColumns}
                rows={givenOutRows}
                empty={<HelpText>—</HelpText>}
              />
            </SectionCard>
          ) : null}
        </div>
      </WorkPage>

      <CountIsLowerDialog
        open={countLowerOpen}
        onOpenChange={setCountLowerOpen}
        title={t('pharmacy:dispense.countLowerTitle')}
        lines={shortRows.map((r) =>
          r.noneInDate
            ? t('pharmacy:dispense.countLowerNoneInDate', {
                name: r.name,
                typed: r.giveNow,
              })
            : t('pharmacy:dispense.countLowerLine', {
                name: r.name,
                available: r.availableInDate,
                typed: r.giveNow,
              }),
        )}
        body={t('pharmacy:dispense.countLowerBody')}
        goBackLabel={t('pharmacy:dispense.goBack')}
        continueLabel={t('pharmacy:dispense.continue')}
        onContinue={() => executeDispense()}
      />

      <Dialog open={notScannedOpen} onOpenChange={setNotScannedOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('pharmacy:dispense.notScannedTitle')}</DialogTitle>
          </DialogHeader>
          <BodyText>
            {t('pharmacy:dispense.notScannedBody', {
              names: notScannedRows.map((r) => r.name).join(', '),
            })}
          </BodyText>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setNotScannedOpen(false)}
            >
              {t('pharmacy:dispense.goBack')}
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                setNotScannedOpen(false)
                if (shortRows.length > 0) setCountLowerOpen(true)
                else executeDispense()
              }}
            >
              {primaryButtonLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {returnTarget && returnTargetInfo ? (
        <TakeBackDialog
          open={Boolean(returnTarget)}
          onOpenChange={(open) => {
            if (!open) setReturnTarget(null)
          }}
          drugName={returnTargetInfo.drugName}
          givenOutQty={returnTargetInfo.maxReturn}
          unitLabel=""
          batchLabel={returnTargetInfo.batchLabel}
          submitting={submitting}
          onConfirm={({ quantity, reason, reusable }) => {
            if (!clinicId) return
            void runLocked(async () => {
              const dispMovs = (
                detail.movsByDispense.get(returnTarget.id) ?? []
              ).filter((m) => m.kind === 'dispense')
              let remaining = quantity
              const batchesPayload: {
                batch_id: string
                movement_id: string
                quantity: number
                removed_movement_id?: string | null
              }[] = []
              for (const m of dispMovs) {
                if (remaining <= 0) break
                const avail = Math.abs(m.quantity)
                const take = Math.min(avail, remaining)
                batchesPayload.push({
                  batch_id: m.batch_id,
                  movement_id: crypto.randomUUID(),
                  quantity: take,
                  removed_movement_id: reusable ? null : crypto.randomUUID(),
                })
                remaining -= take
              }
              if (batchesPayload.length === 0) return
              await recordDispenseReturnOp({
                hospitalCode: normalizedCode,
                clinicId,
                staffId,
                deviceId: outletCtx?.activeDeviceId,
                payload: {
                  id: crypto.randomUUID(),
                  visit_id: visitId,
                  bill_item_id: returnTarget.bill_item_id,
                  quantity,
                  reason,
                  reusable,
                  removed_document_id: reusable ? null : crypto.randomUUID(),
                  batches: batchesPayload,
                },
              })
              setReturnTarget(null)
            })
          }}
        />
      ) : null}

      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('pharmacy:newList.cancelTitle', {
                name: cancelTarget?.name ?? '',
              })}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!cancelTarget) return
              const clean = cancelReason.trim()
              if (!clean) {
                setCancelError(t('pharmacy:newList.cancelError'))
                return
              }
              void runLocked(async () => {
                await cancelBillItemOp({
                  hospitalCode: normalizedCode,
                  clinicId,
                  staffId,
                  deviceId: outletCtx?.activeDeviceId,
                  billItemId: cancelTarget.id,
                  reason: clean,
                })
                setCancelTarget(null)
              })
            }}
          >
            <Field
              label={t('pharmacy:newList.cancelReasonLabel')}
              placeholder={t('pharmacy:newList.cancelReasonPlaceholder')}
              value={cancelReason}
              onChange={setCancelReason}
              error={cancelError || undefined}
              autoFocus
            />
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setCancelTarget(null)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="danger" disabled={submitting}>
                {t('pharmacy:newList.cancelConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <UnknownBarcodeDialog
        open={unknownBarcode !== null}
        barcode={unknownBarcode ?? ''}
        title={t('pharmacy:unknownBarcode.title')}
        barcodeLabel={t('pharmacy:unknownBarcode.barcodeLabel')}
        productLabel={t('pharmacy:unknownBarcode.productLabel')}
        productPlaceholder={t('pharmacy:unknownBarcode.productPlaceholder')}
        packLabel={t('pharmacy:unknownBarcode.packLabel')}
        cancelLabel={t('common:actions.cancel')}
        confirmLabel={t('pharmacy:unknownBarcode.confirm')}
        emptyText={t('pharmacy:emptyTitle')}
        searchQuery={unknownSearch}
        onSearchChange={setUnknownSearch}
        products={unknownBarcodeProducts}
        submitting={submitting}
        onOpenChange={(open) => {
          if (!open) setUnknownBarcode(null)
        }}
        onConfirm={(productId, unitId) => {
          if (!unknownBarcode || !clinicId) return
          const codeStr = unknownBarcode
          void runLocked(async () => {
            await enqueueAndApplyOp(normalizedCode, {
              type: 'barcode.link',
              clinicId,
              deviceId: outletCtx?.activeDeviceId,
              maker: {
                staffId,
                fullName: staffName,
                username: staffUsername,
              },
              expectNewRecord: true,
              payload: {
                id: crypto.randomUUID(),
                product_id: productId,
                unit_id: unitId,
                code: codeStr,
                active: true,
              },
            })
            setUnknownBarcode(null)
            appFeedback.showToast({
              message: t('pharmacy:unknownBarcode.linkedToast', {
                code: codeStr,
              }),
            })
          })
        }}
      />
    </>
  )
}
