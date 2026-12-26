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
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { UnknownBarcodeDialog } from '@/components/shared/UnknownBarcodeDialog'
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
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import { findDuplicateCandidates, searchPatients } from '@/db/patients'
import {
  findProductOptionForPharmacyByBarcode,
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import type { PatientRecord, ProductUnitRecord, VisitRecord } from '@/db/types'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { birthDateFromAge } from '@/rules/patients'
import { roleAllowsAction } from '@/rules/permissions'
import {
  computeNotKnownBatchId,
  formatBoxesAndPieces,
  formatExpiryMonthYear,
  mergeProductDraftRow,
  pickScannedProductUnit,
  resolveUnitSellingPrice,
  selectBatchesForOutflow,
  type BatchStockCandidate,
} from '@/rules/stock'
import { addBillItemsOp, openVisitOp } from '@/sync/cashierOps'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine, useSyncSnapshot } from '@/sync/receiver'

interface NewListOutletContext {
  activeStaffId?: string
  activeStaffName?: string
  activeStaffUsername?: string
  activeStaffRoles?: readonly string[]
  activeDeviceId?: string
}

interface NewListRowDraft {
  id: string
  product_id: string
  name: string
  unit_id: string
  unit_name: string
  unit_size: number
  quantity: number
  unit_price: number | null
  units: ProductUnitRecord[]
  pack_size: number
  pharmacy_qty: number
  pharmacy_batches: BatchStockCandidate[]
}

interface SavedNewListDraft {
  who: '' | 'patient' | 'walk_in'
  patient: PatientRecord | null
  buyerName: string
  rows: NewListRowDraft[]
}

const DRAFT_SCREEN = 'pharmacy:new-list'

export function NewListView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const outletCtx = useOutletContext<NewListOutletContext | undefined>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const todayIso = todayIsoDateInTimeZone(new Date(), timeZone)
  const syncSnap = useSyncSnapshot(normalizedCode)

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
  const staffName = outletCtx?.activeStaffName || fallbackStaff?.name || 'Staff'
  const staffUsername =
    outletCtx?.activeStaffUsername || fallbackStaff?.username || 'staff'
  const staffRoles = outletCtx?.activeStaffRoles ?? fallbackStaff?.roles ?? []
  const canTakePayment = roleAllowsAction(staffRoles, 'payment.record')

  const [productQuery, setProductQuery] = useState('')
  const [rows, setRows] = useState<NewListRowDraft[]>([])
  const [who, setWho] = useState<'' | 'patient' | 'walk_in'>('')
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(
    null,
  )
  const [openVisit, setOpenVisit] = useState<VisitRecord | null>(null)
  const [patientQuery, setPatientQuery] = useState('')
  const [patientMatches, setPatientMatches] = useState<PatientRecord[]>([])
  const [buyerName, setBuyerName] = useState('')
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const [unknownSearch, setUnknownSearch] = useState('')
  const [newPatientOpen, setNewPatientOpen] = useState(false)
  const [npName, setNpName] = useState('')
  const [npPhone, setNpPhone] = useState('')
  const [npSex, setNpSex] = useState<'' | 'female' | 'male' | 'unknown'>('')
  const [npAge, setNpAge] = useState('')
  const [npAgeUnit, setNpAgeUnit] = useState<'years' | 'months'>('years')
  const [npError, setNpError] = useState('')
  const [npDupes, setNpDupes] = useState<PatientRecord[]>([])
  const npDupeShownAtRef = useRef(0)
  const draftLoadedRef = useRef(false)
  const initialScanHandledRef = useRef(false)
  const { submitting, runLocked } = useSubmitLock()

  const { items: catalog, resolvedQuery: catalogResolvedQuery } =
    useProductCatalogSearch(normalizedCode, productQuery, { limit: 12 })
  const { items: unknownCatalog } = useProductCatalogSearch(
    normalizedCode,
    unknownSearch,
    { limit: 10 },
  )

  const persistDraft = useCallback(
    (
      nextWho: '' | 'patient' | 'walk_in',
      nextPatient: PatientRecord | null,
      nextBuyer: string,
      nextRows: NewListRowDraft[],
    ) => {
      if (!staffId) return
      if (
        !nextWho &&
        !nextPatient &&
        !nextBuyer.trim() &&
        nextRows.length === 0
      ) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
        return
      }
      const payload: SavedNewListDraft = {
        who: nextWho,
        patient: nextPatient,
        buyerName: nextBuyer,
        rows: nextRows,
      }
      void savePersonDraft(
        normalizedCode,
        staffId,
        DRAFT_SCREEN,
        payload as unknown as Record<string, unknown>,
      )
    },
    [normalizedCode, staffId],
  )

  useEffect(() => {
    if (!staffId || draftLoadedRef.current) return
    draftLoadedRef.current = true
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then(
      (saved) => {
        if (!saved?.data) return
        const d = saved.data as unknown as Partial<SavedNewListDraft>
        if (d.who) setWho((cur) => cur || d.who!)
        if (d.patient) setSelectedPatient((cur) => cur ?? d.patient!)
        if (d.buyerName) setBuyerName((cur) => cur || d.buyerName!)
        if (Array.isArray(d.rows) && d.rows.length > 0) {
          setRows((cur) => (cur.length > 0 ? cur : d.rows!))
        }
      },
    )
  }, [normalizedCode, staffId])

  useEffect(() => {
    if (!selectedPatient) {
      setOpenVisit(null)
      return
    }
    let cancelled = false
    void findLatestOpenVisitForPatient(
      normalizedCode,
      selectedPatient.id,
      timeZone,
    ).then((v) => {
      if (!cancelled) setOpenVisit(v)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, selectedPatient, timeZone])

  useEffect(() => {
    if (who !== 'patient' || !patientQuery.trim()) {
      setPatientMatches([])
      return
    }
    let cancelled = false
    void searchPatients(normalizedCode, patientQuery, 8).then((res) => {
      if (!cancelled) setPatientMatches(res)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, who, patientQuery])

  const addProductOption = useCallback(
    (
      opt: StockCatalogProductOption,
      opts?: { scannedUnitId?: string; fromScan?: boolean },
    ) => {
      const chosen = opts?.fromScan
        ? pickScannedProductUnit(opt.units, opts.scannedUnitId)
        : (opt.smallestUnit ?? opt.units[0] ?? null)
      if (!chosen) return
      const displayName = [opt.product.name, opt.product.strength]
        .filter(Boolean)
        .join(' ')
      const incoming: NewListRowDraft = {
        id: crypto.randomUUID(),
        product_id: opt.product.id,
        name: displayName,
        unit_id: chosen.id,
        unit_name: chosen.name,
        unit_size: chosen.size,
        quantity: 1,
        unit_price: resolveUnitSellingPrice(opt.units, chosen.id).price,
        units: opt.units,
        pack_size: opt.packSize,
        pharmacy_qty: opt.pharmacyQty,
        pharmacy_batches: opt.pharmacyBatches,
      }
      setRows((prev) => {
        const res = mergeProductDraftRow(prev, incoming)
        persistDraft(who, selectedPatient, buyerName, res.rows)
        if (opts?.fromScan) {
          if (res.merged) {
            appFeedback.showScan({
              kind: 'ok',
              title: t('pharmacy:newList.scanRaised', {
                name: displayName,
                qty: res.rows[res.index].quantity,
              }),
            })
          } else if (chosen.size === 1) {
            appFeedback.showScan({
              kind: 'ok',
              title: t('pharmacy:newList.scanAddedPiece', {
                name: displayName,
              }),
            })
          } else {
            appFeedback.showScan({
              kind: 'ok',
              title: t('pharmacy:newList.scanAddedUnit', {
                name: `${displayName}, ${chosen.name}`,
              }),
            })
          }
        }
        return res.rows
      })
    },
    [who, selectedPatient, buyerName, persistDraft, t],
  )

  // Handle scan that opened New list from the Pharmacy waiting list
  useEffect(() => {
    if (!clinicId || initialScanHandledRef.current) return
    const stateBarcode = (location.state as { scannedBarcode?: string } | null)
      ?.scannedBarcode
    if (!stateBarcode) return
    initialScanHandledRef.current = true
    void findProductOptionForPharmacyByBarcode(
      normalizedCode,
      clinicId,
      stateBarcode,
    ).then((found) => {
      if (!found) {
        setUnknownBarcode(stateBarcode)
        appFeedback.showScan({
          kind: 'bad',
          title: t('pharmacy:newList.scanUnknown', { code: stateBarcode }),
        })
        return
      }
      addProductOption(found.option, {
        scannedUnitId: found.scannedUnitId,
        fromScan: true,
      })
    })
  }, [clinicId, location.state, normalizedCode, addProductOption, t])

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) {
          appFeedback.showScan({
            kind: 'warn',
            title: t('pharmacy:dispense.scanBadCode'),
          })
          return
        }
        void findProductOptionForPharmacyByBarcode(
          normalizedCode,
          clinicId,
          ev.code,
        ).then((found) => {
          if (!found) {
            setUnknownBarcode(ev.code)
            appFeedback.showScan({
              kind: 'bad',
              title: t('pharmacy:newList.scanUnknown', { code: ev.code }),
            })
            return
          }
          addProductOption(found.option, {
            scannedUnitId: found.scannedUnitId,
            fromScan: true,
          })
        })
      },
    })
  }, [normalizedCode, clinicId, addProductOption, t])

  const isAdmittedOrEmergencyOpen = Boolean(
    openVisit &&
    ((openVisit.admitted_at && !openVisit.discharged_at) ||
      openVisit.is_emergency),
  )

  const totalAmount = useMemo(
    () =>
      rows.reduce(
        (sum, r) =>
          r.unit_price === null ? sum : sum + r.unit_price * r.quantity,
        0,
      ),
    [rows],
  )
  const hasUnpriced = rows.some((r) => r.unit_price === null)
  const offlineWalkInBlocked =
    !syncSnap.online && who === 'walk_in' && !canTakePayment

  const boxLabels = useMemo(
    () => ({
      box: t('pharmacy:units.box'),
      boxes: t('pharmacy:units.boxes'),
    }),
    [t],
  )

  const handleSaveList = useCallback(
    (goToPayment: boolean) => {
      if (!clinicId || rows.length === 0 || !who) return
      if (who === 'patient' && !selectedPatient) return
      if (hasUnpriced && !isAdmittedOrEmergencyOpen) return
      if (!goToPayment && offlineWalkInBlocked) return

      // Admitted or emergency patient -> open Dispense directly with items as new rows
      if (who === 'patient' && openVisit && isAdmittedOrEmergencyOpen) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
        navigate(
          hospitalPath(normalizedCode, `pharmacy/dispense/${openVisit.id}`),
          {
            state: {
              newListItems: rows.map((r) => ({
                itemId: r.id,
                productId: r.product_id,
                name: r.name,
                unitName: r.unit_name,
                unitSize: r.unit_size,
                unitPrice: r.unit_price,
                quantity: r.quantity,
              })),
            },
          },
        )
        return
      }

      const itemsPayload = rows.map((r) => ({
        id: r.id,
        kind: 'product' as const,
        service_id: null,
        product_id: r.product_id,
        name: r.name,
        unit_name: r.unit_name,
        unit_size: r.unit_size,
        quantity: r.quantity,
        unit_price: r.unit_price,
        amount: r.unit_price === null ? null : r.unit_price * r.quantity,
        given_at: null,
      }))

      void runLocked(async () => {
        const maker = {
          staffId,
          fullName: staffName,
          username: staffUsername,
        }
        let targetVisitId = ''
        let targetVisitNumber = ''

        if (who === 'patient' && openVisit) {
          targetVisitId = openVisit.id
          targetVisitNumber = openVisit.visit_number
          await addBillItemsOp({
            hospitalCode: normalizedCode,
            clinicId,
            staffId,
            maker,
            deviceId: outletCtx?.activeDeviceId,
            visitId: openVisit.id,
            items: itemsPayload,
            clearDraftScreen: DRAFT_SCREEN,
          })
        } else {
          const opened = await openVisitOp({
            hospitalCode: normalizedCode,
            clinicId,
            staffId,
            maker,
            deviceId: outletCtx?.activeDeviceId,
            patientId: who === 'patient' ? selectedPatient!.id : null,
            isWalkIn: who === 'walk_in',
            buyerName: who === 'walk_in' ? buyerName.trim() || null : null,
            isEmergency: false,
            items: itemsPayload,
          })
          targetVisitId = opened.visitId
          targetVisitNumber = opened.visitNumber
          await clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
        }

        if (goToPayment && canTakePayment) {
          navigate(
            hospitalPath(normalizedCode, `cashier/bill/${targetVisitId}`),
            { state: { openPayment: true } },
          )
          return
        }

        appFeedback.showToast({
          message: t(
            who === 'patient' && openVisit
              ? syncSnap.online
                ? 'pharmacy:newList.addedToVisitToast'
                : 'pharmacy:newList.addedToVisitOfflineToast'
              : syncSnap.online
                ? 'pharmacy:newList.sentToast'
                : 'pharmacy:newList.savedOfflineToast',
            {
              number: targetVisitNumber,
              total: formatMoney(totalAmount, currency, lang, true),
            },
          ),
        })
        navigate(hospitalPath(normalizedCode, 'pharmacy'))
      })
    },
    [
      clinicId,
      rows,
      who,
      selectedPatient,
      hasUnpriced,
      isAdmittedOrEmergencyOpen,
      offlineWalkInBlocked,
      openVisit,
      normalizedCode,
      staffId,
      staffName,
      staffUsername,
      outletCtx?.activeDeviceId,
      buyerName,
      canTakePayment,
      navigate,
      runLocked,
      t,
      totalAmount,
      currency,
      lang,
    ],
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F4' && canTakePayment && rows.length > 0 && who) {
        e.preventDefault()
        handleSaveList(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canTakePayment, rows.length, who, handleSaveList])

  const columns = useMemo<readonly DataTableColumn<NewListRowDraft>[]>(
    () => [
      {
        key: 'item',
        header: t('pharmacy:newList.columns.item'),
        render: (row) => {
          const requestedSmallest = row.quantity * Math.max(1, row.unit_size)
          const selection = selectBatchesForOutflow(
            row.pharmacy_batches,
            requestedSmallest,
            todayIso,
            computeNotKnownBatchId(clinicId, row.product_id),
          )
          const firstAlloc = selection.allocations[0]
          const batchHint = selection.noneInDate
            ? t('pharmacy:newList.noneInDate')
            : firstAlloc?.is_not_known
              ? t('pharmacy:dispense.notKnown')
              : firstAlloc?.expiry_date
                ? t('pharmacy:newList.takeBatch', {
                    batch: firstAlloc.batch_number ?? '—',
                    expiry: formatExpiryMonthYear(firstAlloc.expiry_date),
                  })
                : t('pharmacy:newList.takeBatchNoExpiry', {
                    batch: firstAlloc?.batch_number ?? '—',
                  })
          const stockFormatted = formatBoxesAndPieces(
            row.pharmacy_qty,
            row.pack_size,
            boxLabels,
          )
          const overStock = requestedSmallest > row.pharmacy_qty
          return (
            <div className="flex flex-col gap-0.5">
              <BodyText weight="semibold">{row.name}</BodyText>
              <HelpText>{batchHint}</HelpText>
              {overStock ? (
                <Status
                  tone="warn"
                  label={t('pharmacy:newList.overStockWarn', {
                    stock: stockFormatted,
                  })}
                />
              ) : null}
            </div>
          )
        },
      },
      {
        key: 'unit',
        header: t('pharmacy:newList.columns.unit'),
        render: (row) => (
          <Select
            value={row.unit_id}
            onValueChange={(nextUnitId) => {
              const unit = row.units.find((u) => u.id === nextUnitId)
              if (!unit) return
              setRows((prev) => {
                const next = prev.map((r) =>
                  r.id === row.id
                    ? {
                        ...r,
                        unit_id: unit.id,
                        unit_name: unit.name,
                        unit_size: unit.size,
                        unit_price: resolveUnitSellingPrice(r.units, unit.id)
                          .price,
                      }
                    : r,
                )
                persistDraft(who, selectedPatient, buyerName, next)
                return next
              })
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={t('pharmacy:newList.columns.unit')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {row.units.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.size > 1 ? `${u.name} (${u.size})` : u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ),
      },
      {
        key: 'qty',
        header: t('pharmacy:newList.columns.qty'),
        align: 'center',
        render: (row) => (
          <Quantity
            value={row.quantity}
            editable
            min={1}
            decreaseLabel={`${row.name} -`}
            increaseLabel={`${row.name} +`}
            inputLabel={`${row.name} ${t('pharmacy:newList.columns.qty')}`}
            onChange={(nextQty) => {
              setRows((prev) => {
                const next = prev.map((r) =>
                  r.id === row.id ? { ...r, quantity: nextQty } : r,
                )
                persistDraft(who, selectedPatient, buyerName, next)
                return next
              })
            }}
          />
        ),
      },
      {
        key: 'price',
        header: t('pharmacy:newList.columns.price'),
        align: 'right',
        hideOnCompact: true,
        render: (row) =>
          row.unit_price === null ? (
            <Status tone="warn" label={t('pharmacy:newList.priceNeeded')} />
          ) : (
            <Money amount={row.unit_price} currency={currency} locale={lang} />
          ),
      },
      {
        key: 'amount',
        header: t('pharmacy:newList.columns.amount'),
        align: 'right',
        render: (row) =>
          row.unit_price === null ? (
            <Status tone="warn" label={t('pharmacy:newList.priceNeeded')} />
          ) : (
            <Money
              amount={row.unit_price * row.quantity}
              currency={currency}
              locale={lang}
            />
          ),
      },
      {
        key: 'inPharmacy',
        header: t('pharmacy:newList.columns.inPharmacy'),
        align: 'right',
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {formatBoxesAndPieces(row.pharmacy_qty, row.pack_size, boxLabels)}
          </BodyText>
        ),
      },
      {
        key: 'remove',
        header: '',
        align: 'right',
        render: (row) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setRows((prev) => {
                const next = prev.filter((r) => r.id !== row.id)
                persistDraft(who, selectedPatient, buyerName, next)
                return next
              })
            }}
          >
            {t('pharmacy:newList.columns.remove')}
          </Button>
        ),
      },
    ],
    [
      t,
      todayIso,
      clinicId,
      boxLabels,
      currency,
      lang,
      who,
      selectedPatient,
      buyerName,
      persistDraft,
    ],
  )

  const searchResults = useMemo<SearchBoxResult[]>(
    () =>
      catalog.map((opt) => {
        const unit = opt.smallestUnit ?? opt.units[0]
        return {
          id: opt.product.id,
          name: [opt.product.name, opt.product.strength]
            .filter(Boolean)
            .join(' '),
          meta: formatBoxesAndPieces(opt.pharmacyQty, opt.packSize, boxLabels),
          trailing:
            unit?.selling_price != null
              ? formatMoney(unit.selling_price, currency, lang, true)
              : t('pharmacy:newList.priceNeeded'),
        }
      }),
    [catalog, boxLabels, currency, lang, t],
  )

  const patientSearchResults = useMemo<SearchBoxResult[]>(
    () =>
      patientMatches.map((pt) => ({
        id: pt.id,
        name: pt.full_name,
        meta: [pt.patient_number, pt.phone].filter(Boolean).join(' · '),
      })),
    [patientMatches],
  )

  const createNewPatientNow = async (skipDupeCheck: boolean) => {
    const cleanName = npName.trim()
    if (!cleanName) {
      setNpError(t('pharmacy:newList.newPatientDialog.errorName'))
      return
    }
    if (!npSex) {
      setNpError(t('pharmacy:newList.newPatientDialog.errorSex'))
      return
    }
    setNpError('')
    const ageNum = Number(npAge.trim())
    const hasValidAge =
      npAge.trim().length > 0 && Number.isFinite(ageNum) && ageNum >= 0
    const birthDate = hasValidAge
      ? birthDateFromAge(ageNum, npAgeUnit, new Date(), timeZone)
      : null
    const phone = npPhone.trim() || null

    if (!skipDupeCheck && npDupes.length === 0) {
      const cands = await findDuplicateCandidates(
        normalizedCode,
        cleanName,
        phone ?? '',
      )
      const matches = cands.map((c) => c.patient)
      if (matches.length > 0) {
        npDupeShownAtRef.current = Date.now()
        setNpDupes(matches)
        return
      }
    }

    const newId = crypto.randomUUID()
    const op = await enqueueAndApplyOp(normalizedCode, {
      type: 'patient.create',
      clinicId,
      deviceId: outletCtx?.activeDeviceId,
      maker: {
        staffId,
        fullName: staffName,
        username: staffUsername,
      },
      expectNewRecord: true,
      payload: {
        id: newId,
        full_name: cleanName,
        phone,
        sex: npSex,
        birth_date: birthDate,
        birth_date_is_estimated: hasValidAge,
        is_unknown_patient: false,
      },
    })
    getHospitalSyncEngine(normalizedCode).requestSaveSync()
    const created: PatientRecord = {
      id: newId,
      clinic_id: clinicId,
      patient_number: String(op.payload.patient_number ?? ''),
      full_name: cleanName,
      phone,
      sex: npSex,
      birth_date: birthDate,
      birth_date_is_estimated: hasValidAge,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: staffId,
      created_at: op.created_at,
      seq: 0,
    }
    setSelectedPatient(created)
    persistDraft('patient', created, buyerName, rows)
    setNewPatientOpen(false)
    setNpName('')
    setNpPhone('')
    setNpSex('')
    setNpAge('')
    setNpDupes([])
  }

  const canSendMain =
    rows.length > 0 &&
    Boolean(who) &&
    (who === 'walk_in' || Boolean(selectedPatient)) &&
    (!hasUnpriced || isAdmittedOrEmergencyOpen)

  return (
    <>
      <WorkPage
        title={t('pharmacy:newList.title')}
        controls={
          <SearchBox
            label={t('pharmacy:newList.searchLabel')}
            visibleLabel
            placeholder={t('pharmacy:newList.searchPlaceholder')}
            value={productQuery}
            onChange={setProductQuery}
            results={searchResults}
            resultsQuery={catalogResolvedQuery}
            onSelect={(res) => {
              const found = catalog.find((c) => c.product.id === res.id)
              if (found) addProductOption(found)
            }}
            emptyText={t('pharmacy:newList.emptySearch')}
            autoFocus
          />
        }
        notice={
          hasUnpriced && !isAdmittedOrEmergencyOpen ? (
            <Notice
              tone="warn"
              title={t('pharmacy:newList.priceNeeded')}
              body={t('pharmacy:newList.unpricedNotice')}
            />
          ) : undefined
        }
        panel={
          <SidePanel
            title={t('pharmacy:newList.whoIsItFor')}
            amountLabel={t('pharmacy:newList.total')}
            amountValue={
              <Money
                amount={totalAmount}
                currency={currency}
                locale={lang}
                showCurrency
                size="balance"
              />
            }
            actions={
              <div className="flex flex-col gap-2">
                {who === 'patient' && isAdmittedOrEmergencyOpen ? (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    disabled={!canSendMain || submitting}
                    onClick={() => handleSaveList(false)}
                  >
                    {t('pharmacy:newList.openInDispense')}
                  </Button>
                ) : canTakePayment ? (
                  <>
                    <Button
                      type="button"
                      variant="main"
                      size="lg"
                      shortcut="F4"
                      disabled={!canSendMain || submitting}
                      onClick={() => handleSaveList(true)}
                    >
                      {t('pharmacy:newList.takePayment')}
                    </Button>
                    <Button
                      type="button"
                      variant="other"
                      disabled={
                        !canSendMain || offlineWalkInBlocked || submitting
                      }
                      onClick={() => handleSaveList(false)}
                    >
                      {t('pharmacy:newList.sendToCashier')}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    disabled={
                      !canSendMain || offlineWalkInBlocked || submitting
                    }
                    onClick={() => handleSaveList(false)}
                  >
                    {t('pharmacy:newList.sendToCashier')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="other"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'pharmacy'))
                  }
                >
                  {t('common:actions.cancel')}
                </Button>
              </div>
            }
          >
            <div className="flex flex-col gap-3">
              <Choice
                ariaLabel={t('pharmacy:newList.whoIsItFor')}
                value={who}
                onChange={(v) => {
                  const nextWho = v as 'patient' | 'walk_in'
                  setWho(nextWho)
                  persistDraft(nextWho, selectedPatient, buyerName, rows)
                }}
                options={[
                  { value: 'patient', label: t('pharmacy:newList.patient') },
                  { value: 'walk_in', label: t('pharmacy:newList.walkIn') },
                ]}
              />

              {who === 'patient' ? (
                <div className="flex flex-col gap-2">
                  {selectedPatient ? (
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <BodyText weight="semibold">
                          {selectedPatient.full_name}
                        </BodyText>
                        <HelpText>{selectedPatient.patient_number}</HelpText>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedPatient(null)
                          persistDraft(who, null, buyerName, rows)
                        }}
                      >
                        {t('common:actions.cancel')}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <SearchBox
                        label={t('pharmacy:newList.searchPatientLabel')}
                        visibleLabel
                        placeholder={t(
                          'pharmacy:newList.searchPatientPlaceholder',
                        )}
                        value={patientQuery}
                        onChange={setPatientQuery}
                        results={patientSearchResults}
                        onSelect={(res) => {
                          const pt = patientMatches.find((p) => p.id === res.id)
                          if (pt) {
                            setSelectedPatient(pt)
                            setPatientQuery('')
                            persistDraft('patient', pt, buyerName, rows)
                          }
                        }}
                        emptyText={t('pharmacy:newList.noPatientMatch')}
                        footerAction={{
                          label: t('pharmacy:newList.newPatientButton'),
                          onClick: () => {
                            setNpName(patientQuery.trim())
                            setNpDupes([])
                            setNpError('')
                            setNewPatientOpen(true)
                          },
                        }}
                        autoFocus={false}
                      />
                      {!patientQuery.trim() ? (
                        <Button
                          type="button"
                          variant="other"
                          onClick={() => {
                            setNpName(patientQuery.trim())
                            setNpDupes([])
                            setNpError('')
                            setNewPatientOpen(true)
                          }}
                        >
                          {t('pharmacy:newList.newPatientButton')}
                        </Button>
                      ) : null}
                    </>
                  )}
                  {isAdmittedOrEmergencyOpen ? (
                    <Notice
                      tone="info"
                      title={t('pharmacy:newList.admittedNotice')}
                    />
                  ) : openVisit ? (
                    <Notice
                      tone="info"
                      title={t('pharmacy:newList.openVisitNotice', {
                        number: openVisit.visit_number,
                      })}
                    />
                  ) : null}
                  {!syncSnap.online ? (
                    <Notice
                      tone="warn"
                      title={t('pharmacy:newList.offlinePatient')}
                    />
                  ) : null}
                </div>
              ) : null}

              {who === 'walk_in' ? (
                <div className="flex flex-col gap-2">
                  <Field
                    label={t('pharmacy:newList.buyerNameLabel')}
                    placeholder={t('pharmacy:newList.buyerNamePlaceholder')}
                    value={buyerName}
                    maxLength={160}
                    onChange={(val) => {
                      setBuyerName(val)
                      persistDraft('walk_in', selectedPatient, val, rows)
                    }}
                  />
                  {offlineWalkInBlocked ? (
                    <Notice
                      tone="warn"
                      title={t('pharmacy:newList.offlineWalkIn')}
                    />
                  ) : null}
                </div>
              ) : null}

              {rows.length > 0 ? (
                <HelpText>{t('pharmacy:newList.draftSaved')}</HelpText>
              ) : null}
            </div>
          </SidePanel>
        }
      >
        <SectionCard>
          <DataTable
            columns={columns}
            rows={rows}
            empty={<HelpText>{t('pharmacy:newList.emptyItems')}</HelpText>}
          />
        </SectionCard>
      </WorkPage>

      <Dialog open={newPatientOpen} onOpenChange={setNewPatientOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {npDupes.length > 0
                ? t('pharmacy:newList.newPatientDialog.samePersonTitle')
                : t('pharmacy:newList.newPatientDialog.title')}
            </DialogTitle>
            {npDupes.length > 0 ? (
              <DialogDescription>
                {t('pharmacy:newList.newPatientDialog.samePersonBody')}
              </DialogDescription>
            ) : null}
          </DialogHeader>

          {npDupes.length > 0 ? (
            <div className="flex flex-col gap-2">
              {npDupes.map((cand) => (
                <div
                  key={cand.id}
                  className="flex items-center justify-between gap-3 py-1"
                >
                  <div>
                    <BodyText weight="semibold">{cand.full_name}</BodyText>
                    <HelpText>
                      {[cand.patient_number, cand.phone]
                        .filter(Boolean)
                        .join(' · ')}
                    </HelpText>
                  </div>
                  <Button
                    type="button"
                    variant="main"
                    size="sm"
                    onClick={() => {
                      if (Date.now() - npDupeShownAtRef.current < 600) return
                      setSelectedPatient(cand)
                      persistDraft('patient', cand, buyerName, rows)
                      setNewPatientOpen(false)
                      setNpDupes([])
                    }}
                  >
                    {t('pharmacy:newList.newPatientDialog.useExisting')}
                  </Button>
                </div>
              ))}
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => {
                    if (Date.now() - npDupeShownAtRef.current < 600) return
                    void runLocked(() => createNewPatientNow(true))
                  }}
                >
                  {t('pharmacy:newList.newPatientDialog.createNew')}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                void runLocked(() => createNewPatientNow(false))
              }}
            >
              <Field
                label={t('pharmacy:newList.newPatientDialog.fullName')}
                value={npName}
                onChange={setNpName}
                error={npError || undefined}
                autoFocus
              />
              <Field
                label={t('pharmacy:newList.newPatientDialog.phone')}
                type="tel"
                value={npPhone}
                onChange={setNpPhone}
              />
              <div className="flex flex-col gap-1.5">
                <HelpText>
                  {t('pharmacy:newList.newPatientDialog.sex')}
                </HelpText>
                <Choice
                  ariaLabel={t('pharmacy:newList.newPatientDialog.sex')}
                  value={npSex}
                  onChange={(v) => setNpSex(v as 'female' | 'male' | 'unknown')}
                  options={[
                    {
                      value: 'female',
                      label: t('pharmacy:newList.newPatientDialog.female'),
                    },
                    {
                      value: 'male',
                      label: t('pharmacy:newList.newPatientDialog.male'),
                    },
                    {
                      value: 'unknown',
                      label: t('pharmacy:newList.newPatientDialog.unknown'),
                    },
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label={t('pharmacy:newList.newPatientDialog.age')}
                  value={npAge}
                  onChange={setNpAge}
                />
                <div className="flex flex-col gap-1.5">
                  <HelpText>
                    {t('pharmacy:newList.newPatientDialog.ageUnit')}
                  </HelpText>
                  <Choice
                    ariaLabel={t('pharmacy:newList.newPatientDialog.ageUnit')}
                    value={npAgeUnit}
                    onChange={(v) => setNpAgeUnit(v as 'years' | 'months')}
                    options={[
                      {
                        value: 'years',
                        label: t('pharmacy:newList.newPatientDialog.years'),
                      },
                      {
                        value: 'months',
                        label: t('pharmacy:newList.newPatientDialog.months'),
                      },
                    ]}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setNewPatientOpen(false)}
                >
                  {t('common:actions.cancel')}
                </Button>
                <Button type="submit" variant="main" disabled={submitting}>
                  {t('pharmacy:newList.newPatientDialog.save')}
                </Button>
              </DialogFooter>
            </form>
          )}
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
        emptyText={t('pharmacy:newList.emptySearch')}
        searchQuery={unknownSearch}
        onSearchChange={setUnknownSearch}
        products={unknownCatalog.map((o) => ({
          id: o.product.id,
          name: [o.product.name, o.product.strength].filter(Boolean).join(' '),
          units: o.units.map((u) => ({
            id: u.id,
            label: u.size > 1 ? `${u.name} (${u.size})` : u.name,
          })),
        }))}
        onOpenChange={(open) => {
          if (!open) setUnknownBarcode(null)
        }}
        onConfirm={async (productId, unitId) => {
          if (!unknownBarcode || !clinicId) return
          const codeToLink = unknownBarcode
          await enqueueAndApplyOp(normalizedCode, {
            type: 'barcode.link',
            clinicId,
            deviceId: outletCtx?.activeDeviceId,
            maker: { staffId, fullName: staffName, username: staffUsername },
            payload: {
              id: crypto.randomUUID(),
              product_id: productId,
              unit_id: unitId,
              code: codeToLink,
              active: true,
            },
          })
          getHospitalSyncEngine(normalizedCode).requestSaveSync()
          setUnknownBarcode(null)
          setUnknownSearch('')
          const found = await findProductOptionForPharmacyByBarcode(
            normalizedCode,
            clinicId,
            codeToLink,
          )
          if (found) {
            addProductOption(found.option, {
              scannedUnitId: found.scannedUnitId,
              fromScan: true,
            })
          }
        }}
      />
    </>
  )
}
