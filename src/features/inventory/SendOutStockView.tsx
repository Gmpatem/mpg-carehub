import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import {
  CameraScanButton,
  CameraScannerPanel,
} from '@/components/shared/CameraScannerPanel'
import { Choice } from '@/components/shared/Choice'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import {
  InlineSelect,
  RemoveRowButton,
} from '@/components/shared/InlineControls'
import { Notice } from '@/components/shared/Notice'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  computeLiveStockByProduct,
  findProductUnitByBarcodeForStock,
  getLiveBatchCandidatesForProduct,
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import type { ProductUnitRecord } from '@/db/types'
import { formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { registerScannerClaim, submitExternalScan } from '@/lib/scanner'
import { useCameraLabels } from '@/features/inventory/useCameraLabels'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeNotKnownBatchId,
  formatExpiryMonthYear,
  isExpiryPassed,
  packsToSmallest,
  selectBatchesForOutflow,
  type BatchStockCandidate,
  type StockDepartment,
} from '@/rules/stock'
import {
  closeStockRequestOp,
  recordStockGiveOp,
  recordStockTransferOp,
} from '@/sync/stockApply'

const DRAFT_SCREEN = 'stock.send_out'

type SendOutTarget =
  | ''
  | 'pharmacy'
  | 'ward'
  | 'laboratory'
  | 'theatre'
  | 'emergency'
  | 'other'
  | 'to_store'

interface SendOutLineDraft {
  lineId: string
  productId: string
  name: string
  units: ProductUnitRecord[]
  unitId: string
  quantity: number
  storeQty: number
  pharmacyQty: number
}

export function SendOutStockView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const location = useLocation()
  const stateRequestId =
    (location.state as { requestId?: string } | null)?.requestId ?? null
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
  const todayIso = todayIsoDateInTimeZone(new Date(), timeZone)

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((s) => {
        if (!cancelled && s) setFallbackStaffId(s.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [target, setTarget] = useState<SendOutTarget>('')
  const [takenBy, setTakenBy] = useState('')
  const [takenByError, setTakenByError] = useState('')
  const [prevTakenByNames, setPrevTakenByNames] = useState<string[]>([])
  useEffect(() => {
    if (
      !clinicId ||
      !target ||
      target === 'pharmacy' ||
      target === 'to_store'
    ) {
      setPrevTakenByNames([])
      return
    }
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .stock_documents.where('clinic_id')
      .equals(clinicId)
      .and(
        (d) =>
          d.kind === 'given' && d.department === target && Boolean(d.taken_by),
      )
      .toArray()
      .then((docs) => {
        if (cancelled) return
        const names = Array.from(
          new Set(docs.map((d) => d.taken_by!.trim()).filter(Boolean)),
        ).sort((a, b) => a.localeCompare(b))
        setPrevTakenByNames(names)
      })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, clinicId, target])
  const cameraLabels = useCameraLabels()
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraLineId, setCameraLineId] = useState<string | null>(null)
  const [cameraExpiredMsg, setCameraExpiredMsg] = useState<string | null>(null)
  const [cameraEarlierBatch, setCameraEarlierBatch] = useState<string | null>(
    null,
  )
  const cameraOpenRef = useRef(false)
  useEffect(() => {
    cameraOpenRef.current = cameraOpen
  }, [cameraOpen])
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<SendOutLineDraft[]>([])
  const [requestId, setRequestId] = useState<string | null>(stateRequestId)
  const [closeReqOpen, setCloseReqOpen] = useState(false)
  const [closeReqReason, setCloseReqReason] = useState('')
  const [closeReqError, setCloseReqError] = useState<string | undefined>()
  const [batchMap, setBatchMap] = useState<
    Record<string, BatchStockCandidate[]>
  >({})
  const [searchQuery, setSearchQuery] = useState('')
  const [countLowerOpen, setCountLowerOpen] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const sourceLoc = target === 'to_store' ? 'pharmacy' : 'store'

  const prefilledReqRef = useRef<string | null>(null)
  useEffect(() => {
    if (!stateRequestId || prefilledReqRef.current === stateRequestId) return
    prefilledReqRef.current = stateRequestId
    setRequestId(stateRequestId)
    void (async () => {
      const db = getHospitalDb(normalizedCode)
      const req = await db.stock_requests.get(stateRequestId)
      if (!req) return
      const prodIds = req.lines.map((l) => l.product_id)
      const [prodsRaw, allUnits, liveByProd] = await Promise.all([
        db.products.bulkGet(prodIds),
        db.product_units.where('product_id').anyOf(prodIds).toArray(),
        computeLiveStockByProduct(db, prodIds),
      ])
      const loadedLines: SendOutLineDraft[] = []
      for (const rl of req.lines) {
        const p = prodsRaw.find((x) => x?.id === rl.product_id)
        if (!p) continue
        const pUnits = allUnits
          .filter((u) => u.product_id === p.id && u.active)
          .sort((a, b) => a.size - b.size)
        const smallest = pUnits.find((u) => u.size === 1) ?? pUnits[0]
        if (!smallest) continue
        const live = liveByProd.get(p.id) ?? { store: 0, pharmacy: 0 }
        loadedLines.push({
          lineId: crypto.randomUUID(),
          productId: p.id,
          name: [p.name, p.strength].filter(Boolean).join(' '),
          units: pUnits,
          unitId: smallest.id,
          quantity: rl.quantity,
          storeQty: live.store,
          pharmacyQty: live.pharmacy,
        })
      }
      setTarget('pharmacy')
      setNote(req.note ?? '')
      setLines(loadedLines)
    })()
  }, [stateRequestId, normalizedCode])

  const draftLoadedRef = useRef('')
  useEffect(() => {
    if (stateRequestId) return
    if (!staffId || draftLoadedRef.current === staffId) return
    draftLoadedRef.current = staffId
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (!d) return
      if (typeof d.data.target === 'string') {
        setTarget(d.data.target as SendOutTarget)
      }
      if (typeof d.data.note === 'string') setNote(d.data.note)
      if (Array.isArray(d.data.lines)) {
        setLines(d.data.lines as SendOutLineDraft[])
      }
    })
  }, [normalizedCode, staffId])

  const persistDraft = useCallback(
    (
      nextTarget: SendOutTarget,
      nextNote: string,
      nextLines: SendOutLineDraft[],
    ) => {
      if (!staffId) return
      if (!nextTarget && !nextNote && nextLines.length === 0) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          target: nextTarget,
          note: nextNote,
          lines: nextLines,
        })
      }
    },
    [normalizedCode, staffId],
  )

  useEffect(() => {
    if (lines.length === 0) return
    let cancelled = false
    const uniqueIds = Array.from(new Set(lines.map((l) => l.productId)))
    void Promise.all(
      uniqueIds.map((pid) =>
        getLiveBatchCandidatesForProduct(normalizedCode, pid, sourceLoc).then(
          (cands) => [pid, cands] as const,
        ),
      ),
    ).then((entries) => {
      if (cancelled) return
      const next: Record<string, BatchStockCandidate[]> = {}
      for (const [pid, cands] of entries) next[pid] = cands
      setBatchMap(next)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, lines, sourceLoc])

  const { items: catalog, resolvedQuery: catalogResolvedQuery } =
    useProductCatalogSearch(normalizedCode, searchQuery, {
      limit: 12,
    })

  const addProductLine = useCallback(
    (opt: StockCatalogProductOption, preferredUnitId?: string) => {
      if (opt.units.length === 0) return
      const chosen =
        opt.units.find((u) => u.id === preferredUnitId) ??
        opt.units.find((u) => u.size > 1) ??
        opt.units[0]
      const newLineId = crypto.randomUUID()
      setLines((prev) => {
        const next: SendOutLineDraft[] = [
          ...prev,
          {
            lineId: newLineId,
            productId: opt.product.id,
            name: [opt.product.name, opt.product.strength]
              .filter(Boolean)
              .join(' '),
            units: opt.units,
            unitId: chosen.id,
            quantity: 1,
            storeQty: opt.storeQty,
            pharmacyQty: opt.pharmacyQty,
          },
        ]
        persistDraft(target, note, next)
        return next
      })
      return newLineId
    },
    [target, note, persistDraft],
  )

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              if (cameraOpenRef.current) {
                appFeedback.showScan({
                  kind: 'bad',
                  title: t('inventory:camera.scanNotFound', {
                    code: event.code,
                  }),
                })
              }
              return
            }
            if (
              event.expiryDate &&
              isExpiryPassed(event.expiryDate, todayIso)
            ) {
              const msg = t('inventory:camera.expiredRefused')
              if (cameraOpenRef.current) {
                setCameraExpiredMsg(msg)
                setCameraLineId(null)
                setCameraEarlierBatch(null)
              }
              appFeedback.showScan({ kind: 'bad', title: msg })
              return
            }
            const addedId = addProductLine(
              {
                product: hit.product,
                units: hit.units,
                smallestUnit: hit.unit,
                storeQty: 0,
                pharmacyQty: 0,
                packSize: hit.units.reduce((m, u) => Math.max(m, u.size), 1),
                pharmacyBatches: [],
              },
              hit.unit.id,
            )
            if (cameraOpenRef.current && addedId) {
              setCameraExpiredMsg(null)
              setCameraLineId(addedId)
              setCameraEarlierBatch(null)
              if (event.batchNumber) {
                const scannedBatch = event.batchNumber.trim().toUpperCase()
                void getLiveBatchCandidatesForProduct(
                  normalizedCode,
                  hit.product.id,
                  sourceLoc,
                ).then((cands) => {
                  const inDate = cands
                    .filter(
                      (c) =>
                        c.quantity > 0 &&
                        c.expiry_date &&
                        !isExpiryPassed(c.expiry_date, todayIso),
                    )
                    .sort((a, b) =>
                      (a.expiry_date ?? '').localeCompare(b.expiry_date ?? ''),
                    )
                  const scannedCand = inDate.find(
                    (c) =>
                      (c.batch_number ?? '').trim().toUpperCase() ===
                      scannedBatch,
                  )
                  const earliest = inDate[0]
                  if (
                    earliest &&
                    scannedCand &&
                    earliest.batch_id !== scannedCand.batch_id &&
                    (earliest.expiry_date ?? '') <
                      (scannedCand.expiry_date ?? '')
                  ) {
                    setCameraEarlierBatch(
                      earliest.batch_number || earliest.expiry_date || '',
                    )
                  }
                })
              }
            }
          },
        )
      },
    })
  }, [clinicId, normalizedCode, addProductLine, todayIso, sourceLoc, t])

  const previewByLine = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof selectBatchesForOutflow> & { smallestQty: number }
    >()
    if (!clinicId) return map
    for (const l of lines) {
      const unit = l.units.find((u) => u.id === l.unitId) ?? l.units[0]
      const smallestQty = packsToSmallest(l.quantity, unit?.size ?? 1)
      const sel = selectBatchesForOutflow(
        batchMap[l.productId] ?? [],
        smallestQty,
        todayIso,
        computeNotKnownBatchId(clinicId, l.productId),
      )
      map.set(l.lineId, { ...sel, smallestQty })
    }
    return map
  }, [clinicId, lines, batchMap, todayIso])

  const shortLines = lines.filter(
    (l) => (previewByLine.get(l.lineId)?.shortfall ?? 0) > 0,
  )

  const executeSend = () => {
    if (!clinicId || !target || lines.length === 0 || submitting) return
    void runLocked(async () => {
      const docId = crypto.randomUUID()
      const docDate = todayIso
      if (target === 'pharmacy' || target === 'to_store') {
        const transferLines = lines.flatMap((l) => {
          const prev = previewByLine.get(l.lineId)
          return (prev?.allocations ?? [])
            .filter((a) => a.quantity > 0)
            .map((a) => ({
              product_id: l.productId,
              batch_id: a.batch_id,
              out_movement_id: crypto.randomUUID(),
              in_movement_id: crypto.randomUUID(),
              quantity: a.quantity,
              is_not_known: a.is_not_known,
            }))
        })
        await recordStockTransferOp({
          hospitalCode: normalizedCode,
          clinicId,
          staffId,
          deviceId: outletCtx?.activeDeviceId,
          clearDraftScreen: DRAFT_SCREEN,
          payload: {
            document_id: docId,
            direction: target === 'to_store' ? 'to_store' : 'to_pharmacy',
            doc_date: docDate,
            note: note.trim() || null,
            request_id: target === 'pharmacy' ? requestId : null,
            lines: transferLines,
          },
        })
        appFeedback.showToast({
          message:
            target === 'to_store'
              ? t('inventory:sendOut.sentBackToast', { count: lines.length })
              : t('inventory:sendOut.sentPharmacyToast', {
                  count: lines.length,
                }),
        })
      } else {
        const giveLines = lines.flatMap((l) => {
          const prev = previewByLine.get(l.lineId)
          return (prev?.allocations ?? [])
            .filter((a) => a.quantity > 0)
            .map((a) => ({
              product_id: l.productId,
              batch_id: a.batch_id,
              movement_id: crypto.randomUUID(),
              quantity: a.quantity,
              is_not_known: a.is_not_known,
            }))
        })
        await recordStockGiveOp({
          hospitalCode: normalizedCode,
          clinicId,
          staffId,
          deviceId: outletCtx?.activeDeviceId,
          clearDraftScreen: DRAFT_SCREEN,
          payload: {
            document_id: docId,
            department: target as StockDepartment,
            taken_by: takenBy.trim() || null,
            doc_date: docDate,
            note: note.trim() || null,
            lines: giveLines,
          },
        })
        appFeedback.showToast({
          message: t('inventory:sendOut.givenDeptToast', {
            department: t(`inventory:departments.${target}`),
            count: lines.length,
          }),
        })
      }
      setCountLowerOpen(false)
      navigate(hospitalPath(normalizedCode, 'stock'))
    })
  }

  const handleConfirm = () => {
    if (!target || lines.length === 0 || submitting) return
    if (shortLines.length > 0) {
      setCountLowerOpen(true)
      return
    }
    executeSend()
  }

  const confirmLabel =
    target === 'pharmacy'
      ? t('inventory:sendOut.confirmPharmacy')
      : target === 'to_store'
        ? t('inventory:sendOut.confirmBack')
        : target
          ? t('inventory:sendOut.confirmDept')
          : t('inventory:sendOut.confirmDefault')

  const searchResults = useMemo<SearchBoxResult[]>(
    () =>
      catalog.map((opt) => ({
        id: opt.product.id,
        name: [opt.product.name, opt.product.strength]
          .filter(Boolean)
          .join(' '),
        meta: `${opt.storeQty} / ${opt.pharmacyQty}`,
      })),
    [catalog],
  )

  return (
    <>
      <WorkPage
        title={t('inventory:sendOut.title')}
        subtitle={
          target === 'to_store'
            ? t('inventory:sendOut.fromPharmacy')
            : undefined
        }
        controls={
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <HelpText>{t('inventory:sendOut.whereTo')}</HelpText>
              <Choice
                ariaLabel={t('inventory:sendOut.whereTo')}
                value={target}
                onChange={(v) => {
                  const nt = v as SendOutTarget
                  setTarget(nt)
                  persistDraft(nt, note, lines)
                }}
                options={[
                  {
                    value: 'pharmacy',
                    label: t('inventory:sendOut.places.pharmacy'),
                  },
                  { value: 'ward', label: t('inventory:sendOut.places.ward') },
                  {
                    value: 'laboratory',
                    label: t('inventory:sendOut.places.laboratory'),
                  },
                  {
                    value: 'theatre',
                    label: t('inventory:sendOut.places.theatre'),
                  },
                  {
                    value: 'emergency',
                    label: t('inventory:sendOut.places.emergency'),
                  },
                  {
                    value: 'other',
                    label: t('inventory:sendOut.places.other'),
                  },
                  {
                    value: 'to_store',
                    label: t('inventory:sendOut.places.to_store'),
                  },
                ]}
              />
              {target && target !== 'pharmacy' && target !== 'to_store' ? (
                <div className="flex flex-col gap-2">
                  <HelpText>{t('inventory:sendOut.deptHint')}</HelpText>
                  <div className="max-w-sm">
                    <Field
                      label={t('inventory:sendOut.takenByLabel')}
                      maxLength={80}
                      value={takenBy}
                      error={takenByError || undefined}
                      onChange={(val) => {
                        setTakenBy(val)
                        if (takenByError) setTakenByError('')
                      }}
                    />
                    {prevTakenByNames.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {prevTakenByNames.slice(0, 6).map((name) => (
                          <Button
                            key={name}
                            type="button"
                            variant="other"
                            size="sm"
                            onClick={() => {
                              setTakenBy(name)
                              setTakenByError('')
                            }}
                          >
                            {name}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-52 flex-1">
                <SearchBox
                  label={t('inventory:sendOut.addProductLabel')}
                  placeholder={t('inventory:sendOut.addProductPlaceholder')}
                  value={searchQuery}
                  onChange={setSearchQuery}
                  results={searchResults}
                  resultsQuery={catalogResolvedQuery}
                  onSelect={(res) => {
                    const found = catalog.find((c) => c.product.id === res.id)
                    if (found) addProductLine(found)
                  }}
                  emptyText={t('inventory:emptyTitle')}
                  autoFocus
                />
              </div>
              <CameraScanButton
                label={t('inventory:camera.button')}
                onClick={() => {
                  setCameraOpen((prev) => !prev)
                  setCameraLineId(null)
                  setCameraExpiredMsg(null)
                  setCameraEarlierBatch(null)
                }}
              />
            </div>
            <CameraScannerPanel
              open={cameraOpen}
              paused={Boolean(cameraLineId || cameraExpiredMsg)}
              onDetected={(raw) => {
                submitExternalScan(raw)
              }}
              onClose={() => {
                setCameraOpen(false)
                setCameraLineId(null)
                setCameraExpiredMsg(null)
                setCameraEarlierBatch(null)
              }}
              onNextBox={() => {
                setCameraLineId(null)
                setCameraExpiredMsg(null)
                setCameraEarlierBatch(null)
              }}
              onDone={() => {
                setCameraOpen(false)
                setCameraLineId(null)
                setCameraExpiredMsg(null)
                setCameraEarlierBatch(null)
              }}
              labels={cameraLabels}
              result={
                cameraExpiredMsg ? (
                  <Notice tone="bad" title={cameraExpiredMsg} />
                ) : (
                  (() => {
                    const activeLine = lines.find(
                      (l) => l.lineId === cameraLineId,
                    )
                    if (!activeLine) return null
                    return (
                      <div className="flex flex-col gap-2">
                        <BodyText weight="semibold">{activeLine.name}</BodyText>
                        {cameraEarlierBatch ? (
                          <Notice
                            tone="warn"
                            title={t('inventory:camera.earlierExpiryWarn', {
                              batch: cameraEarlierBatch,
                            })}
                          />
                        ) : null}
                        <div className="flex flex-wrap items-center gap-3">
                          <InlineSelect
                            ariaLabel={`${activeLine.name} ${t('inventory:sendOut.columns.unit')}`}
                            value={activeLine.unitId}
                            options={activeLine.units.map((u) => ({
                              value: u.id,
                              label:
                                u.size > 1 ? `${u.name} (${u.size})` : u.name,
                            }))}
                            onChange={(val) => {
                              const next = lines.map((x) =>
                                x.lineId === activeLine.lineId
                                  ? { ...x, unitId: val }
                                  : x,
                              )
                              setLines(next)
                              persistDraft(target, note, next)
                            }}
                          />
                          <Quantity
                            value={activeLine.quantity}
                            decreaseLabel="−"
                            increaseLabel="+"
                            inputLabel={`${activeLine.name} ${t('inventory:sendOut.columns.quantity')}`}
                            onChange={(val) => {
                              const next = lines.map((x) =>
                                x.lineId === activeLine.lineId
                                  ? { ...x, quantity: Math.max(1, val) }
                                  : x,
                              )
                              setLines(next)
                              persistDraft(target, note, next)
                            }}
                          />
                        </div>
                      </div>
                    )
                  })()
                )
              }
            />
          </div>
        }
        panel={
          <SidePanel
            title={t('inventory:sendOut.summaryTitle')}
            facts={[
              {
                label: t('inventory:sendOut.to'),
                value: target ? t(`inventory:sendOut.places.${target}`) : '—',
              },
              {
                label: t('inventory:sendOut.products'),
                value: String(lines.length),
              },
            ]}
            actions={
              <div className="flex flex-col gap-2">
                {!target ? (
                  <HelpText>{t('inventory:sendOut.chooseFirst')}</HelpText>
                ) : null}
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  disabled={
                    submitting ||
                    !target ||
                    lines.length === 0 ||
                    (target !== 'pharmacy' &&
                      target !== 'to_store' &&
                      !takenBy.trim())
                  }
                  onClick={handleConfirm}
                >
                  {confirmLabel}
                </Button>
                {requestId ? (
                  <Button
                    type="button"
                    variant="other"
                    disabled={submitting}
                    onClick={() => {
                      setCloseReqError(undefined)
                      setCloseReqOpen(true)
                    }}
                  >
                    {t('inventory:requests.closeButton')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="other"
                  shortcut="Esc"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'stock'))
                  }
                >
                  {t('inventory:sendOut.backToStock')}
                </Button>
              </div>
            }
          >
            <Field
              label={t('inventory:sendOut.noteOptional')}
              value={note}
              onChange={(val) => {
                setNote(val)
                persistDraft(target, val, lines)
              }}
              maxLength={240}
            />
          </SidePanel>
        }
      >
        <SectionCard>
          {lines.length === 0 ? (
            <HelpText>{t('inventory:sendOut.addProductPlaceholder')}</HelpText>
          ) : (
            <DataTable
              mobileCards
              rows={lines.map((l) => ({ ...l, id: l.lineId }))}
              columns={
                [
                  {
                    key: 'product',
                    header: t('inventory:sendOut.columns.product'),
                    render: (line) => {
                      const prev = previewByLine.get(line.lineId)
                      const parts = (prev?.allocations ?? [])
                        .map((a) =>
                          a.is_not_known
                            ? t('inventory:product.notKnown')
                            : [
                                a.batch_number || '—',
                                a.expiry_date
                                  ? formatExpiryMonthYear(a.expiry_date)
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(', '),
                        )
                        .join(' · ')
                      return (
                        <div className="flex flex-col gap-0.5">
                          <BodyText weight="semibold">{line.name}</BodyText>
                          {prev?.noneInDate ? (
                            <Status
                              tone="bad"
                              label={t('inventory:sendOut.noneInDate')}
                            />
                          ) : parts ? (
                            <HelpText>
                              {t('inventory:sendOut.takeLine', { parts })}
                            </HelpText>
                          ) : null}
                        </div>
                      )
                    },
                  },
                  {
                    key: 'store',
                    header: t('inventory:sendOut.columns.inStore'),
                    align: 'right',
                    render: (line) => (
                      <BodyText numeric>
                        {formatInteger(line.storeQty, lang)}
                      </BodyText>
                    ),
                  },
                  {
                    key: 'pharmacy',
                    header: t('inventory:sendOut.columns.inPharmacy'),
                    align: 'right',
                    render: (line) => (
                      <BodyText numeric>
                        {formatInteger(line.pharmacyQty, lang)}
                      </BodyText>
                    ),
                  },
                  {
                    key: 'unit',
                    header: t('inventory:sendOut.columns.unit'),
                    render: (line) => (
                      <InlineSelect
                        ariaLabel={`${line.name} ${t('inventory:sendOut.columns.unit')}`}
                        value={line.unitId}
                        options={line.units.map((u) => ({
                          value: u.id,
                          label: u.size > 1 ? `${u.name} (${u.size})` : u.name,
                        }))}
                        onChange={(val) => {
                          const next = lines.map((x) =>
                            x.lineId === line.lineId
                              ? { ...x, unitId: val }
                              : x,
                          )
                          setLines(next)
                          persistDraft(target, note, next)
                        }}
                      />
                    ),
                  },
                  {
                    key: 'qty',
                    header: t('inventory:sendOut.columns.quantity'),
                    align: 'right',
                    render: (line) => (
                      <Quantity
                        value={line.quantity}
                        min={1}
                        decreaseLabel="−"
                        increaseLabel="+"
                        inputLabel={t('inventory:sendOut.columns.quantity')}
                        onChange={(nextQty) => {
                          const next = lines.map((x) =>
                            x.lineId === line.lineId
                              ? { ...x, quantity: nextQty }
                              : x,
                          )
                          setLines(next)
                          persistDraft(target, note, next)
                        }}
                      />
                    ),
                  },
                  {
                    key: 'remove',
                    header: '',
                    align: 'right',
                    render: (line) => (
                      <RemoveRowButton
                        ariaLabel={t('common:actions.cancel')}
                        onClick={() => {
                          const next = lines.filter(
                            (x) => x.lineId !== line.lineId,
                          )
                          setLines(next)
                          persistDraft(target, note, next)
                        }}
                      />
                    ),
                  },
                ] satisfies readonly DataTableColumn<
                  SendOutLineDraft & { id: string }
                >[]
              }
            />
          )}
        </SectionCard>
      </WorkPage>

      <CountIsLowerDialog
        open={countLowerOpen}
        onOpenChange={setCountLowerOpen}
        title={t('inventory:countLower.title')}
        lines={shortLines.map((l) => {
          const prev = previewByLine.get(l.lineId)
          return prev?.noneInDate
            ? t('inventory:countLower.noneInDate', {
                name: l.name,
                typed: prev.smallestQty,
              })
            : t('inventory:countLower.line', {
                name: l.name,
                available: prev?.availableInDate ?? 0,
                typed: prev?.smallestQty ?? 0,
              })
        })}
        body={t('inventory:countLower.body')}
        goBackLabel={t('inventory:countLower.goBack')}
        continueLabel={t('inventory:countLower.continue')}
        onContinue={() => executeSend()}
      />

      <Dialog open={closeReqOpen} onOpenChange={setCloseReqOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('inventory:requests.closeTitle')}</DialogTitle>
            <DialogDescription>
              {t('inventory:requests.closeBody')}
            </DialogDescription>
          </DialogHeader>
          <Field
            label={t('inventory:requests.reasonLabel')}
            value={closeReqReason}
            onChange={(val) => {
              setCloseReqReason(val)
              setCloseReqError(undefined)
            }}
            error={closeReqError}
            maxLength={240}
            autoFocus
          />
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setCloseReqOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => {
                if (!requestId || !clinicId) return
                const reason = closeReqReason.trim()
                if (!reason) {
                  setCloseReqError(t('inventory:requests.reasonRequired'))
                  return
                }
                void runLocked(async () => {
                  await closeStockRequestOp({
                    hospitalCode: normalizedCode,
                    clinicId,
                    staffId,
                    deviceId: outletCtx?.activeDeviceId,
                    payload: { request_id: requestId, reason },
                  })
                  appFeedback.showToast({
                    message: t('inventory:requests.closedToast'),
                  })
                  setCloseReqOpen(false)
                  navigate(hospitalPath(normalizedCode, 'stock'))
                })
              }}
            >
              {t('inventory:requests.closeConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
