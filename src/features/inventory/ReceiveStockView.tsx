import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import {
  CameraScanButton,
  CameraScannerPanel,
} from '@/components/shared/CameraScannerPanel'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import {
  InlineSelect,
  InlineTextInput,
  RemoveRowButton,
} from '@/components/shared/InlineControls'
import { Notice } from '@/components/shared/Notice'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import {
  UnknownBarcodeDialog,
  type UnknownBarcodeProductChoice,
} from '@/components/shared/UnknownBarcodeDialog'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findDuplicateDelivery,
  findProductUnitByBarcodeForStock,
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import type { ProductUnitRecord } from '@/db/types'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { registerScannerClaim, submitExternalScan } from '@/lib/scanner'
import { useCameraLabels } from '@/features/inventory/useCameraLabels'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  formatExpiryMonthYear,
  isExpiryPassed,
  packsToSmallest,
  parseExpiryMonthYear,
} from '@/rules/stock'
import { AddNewProductDialog } from '@/features/inventory/AddNewProductDialog'
import { Choice } from '@/components/shared/Choice'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { recordStockReceiveOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'stock.receive'
const RECEIVE_MODE_STORAGE_KEY = 'mpg_receive_mode'

interface ReceiveLineDraft {
  lineId: string
  productId: string
  name: string
  units: ProductUnitRecord[]
  unitId: string
  qtyStr: string
  batchNumber: string
  expiryStr: string
  costStr: string
  batchFromScan?: boolean
  expiryFromScan?: boolean
}

export function ReceiveStockView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['inventory', 'common'])
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeStaffName?: string
    activeStaffUsername?: string
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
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
      .then((s) => {
        if (!cancelled && s) {
          setFallbackStaff({
            id: s.staff_id,
            name: s.full_name,
            username: s.username,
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

  const [supplier, setSupplier] = useState('')
  const [invoice, setInvoice] = useState('')
  const [docDateOverride, setDocDateOverride] = useState<string | null>(null)
  const docDate = docDateOverride ?? todayIso
  const [lines, setLines] = useState<ReceiveLineDraft[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [dupDate, setDupDate] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [showErrors, setShowErrors] = useState(false)
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const cameraLabels = useCameraLabels()
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraLineId, setCameraLineId] = useState<string | null>(null)
  const [cameraExpiredMsg, setCameraExpiredMsg] = useState<string | null>(null)
  const [cameraUnknownCode, setCameraUnknownCode] = useState<string | null>(
    null,
  )
  const cameraOpenRef = useRef(false)
  useEffect(() => {
    cameraOpenRef.current = cameraOpen
  }, [cameraOpen])
  const [unknownSearch, setUnknownSearch] = useState('')
  const [newProductOpen, setNewProductOpen] = useState(false)
  const [newProductBarcode, setNewProductBarcode] = useState<string | null>(
    null,
  )
  const [inputMode, setInputMode] = useState<'scan' | 'type'>(() => {
    try {
      const saved = localStorage.getItem(RECEIVE_MODE_STORAGE_KEY)
      return saved === 'type' ? 'type' : 'scan'
    } catch {
      return 'scan'
    }
  })
  const { submitting, runLocked } = useSubmitLock()

  const draftLoadedRef = useRef('')
  useEffect(() => {
    if (!staffId || draftLoadedRef.current === staffId) return
    draftLoadedRef.current = staffId
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (!d) return
      if (typeof d.data.supplier === 'string') setSupplier(d.data.supplier)
      if (typeof d.data.invoice === 'string') setInvoice(d.data.invoice)
      if (typeof d.data.docDate === 'string') setDocDateOverride(d.data.docDate)
      if (Array.isArray(d.data.lines)) {
        setLines(d.data.lines as ReceiveLineDraft[])
      }
    })
  }, [normalizedCode, staffId])

  const persistDraft = useCallback(
    (
      nextSupplier: string,
      nextInvoice: string,
      nextDate: string,
      nextLines: ReceiveLineDraft[],
    ) => {
      if (!staffId) return
      if (!nextSupplier && !nextInvoice && nextLines.length === 0) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          supplier: nextSupplier,
          invoice: nextInvoice,
          docDate: nextDate,
          lines: nextLines,
        })
      }
    },
    [normalizedCode, staffId],
  )

  useEffect(() => {
    if (!supplier.trim() || !invoice.trim()) {
      setDupDate(null)
      return
    }
    let cancelled = false
    void findDuplicateDelivery(normalizedCode, supplier, invoice).then(
      (hit) => {
        if (!cancelled) setDupDate(hit?.doc_date ?? null)
      },
    )
    return () => {
      cancelled = true
    }
  }, [normalizedCode, supplier, invoice])

  const { items: catalog, resolvedQuery: catalogResolvedQuery } =
    useProductCatalogSearch(normalizedCode, searchQuery, {
      limit: 12,
    })
  const { items: unknownCatalog } = useProductCatalogSearch(
    normalizedCode,
    unknownSearch,
    { limit: 10 },
  )

  const addProductLine = useCallback(
    (
      opt: StockCatalogProductOption,
      preferredUnitId?: string,
      scanMeta?: {
        fromScan?: boolean
        batchNumber?: string | null
        expiryDate?: string | null
      },
    ) => {
      if (opt.units.length === 0) return
      const chosen =
        opt.units.find((u) => u.id === preferredUnitId) ??
        opt.units.find((u) => u.size > 1) ??
        opt.units[0]
      const cleanBatch = scanMeta?.batchNumber?.trim().toUpperCase() ?? ''
      const formattedExpiry = scanMeta?.expiryDate
        ? formatExpiryMonthYear(scanMeta.expiryDate)
        : ''
      const displayName = [opt.product.name, opt.product.strength]
        .filter(Boolean)
        .join(' ')

      setLines((prev) => {
        const matchIdx = scanMeta?.fromScan
          ? prev.findIndex(
              (l) =>
                l.productId === opt.product.id &&
                l.unitId === chosen.id &&
                l.batchNumber.trim().toUpperCase() === cleanBatch &&
                l.expiryStr.trim() === formattedExpiry,
            )
          : -1
        let next: ReceiveLineDraft[]
        let focusLineId: string
        if (matchIdx >= 0) {
          focusLineId = prev[matchIdx].lineId
          const curQty = Math.trunc(
            Number(prev[matchIdx].qtyStr.replace(/\D+/g, '') || '0'),
          )
          const nextQty = curQty + 1
          next = prev.map((l, i) =>
            i === matchIdx ? { ...l, qtyStr: String(nextQty) } : l,
          )
          appFeedback.showScan({
            kind: 'ok',
            title: t('inventory:receive.scanRaised', {
              name: displayName,
              qty: nextQty,
            }),
          })
        } else {
          const newLineId = crypto.randomUUID()
          focusLineId = newLineId
          next = [
            ...prev,
            {
              lineId: newLineId,
              productId: opt.product.id,
              name: displayName,
              units: opt.units,
              unitId: chosen.id,
              qtyStr: '1',
              batchNumber: cleanBatch,
              expiryStr: formattedExpiry,
              costStr: '',
              batchFromScan: Boolean(cleanBatch),
              expiryFromScan: Boolean(formattedExpiry),
            },
          ]
          if (scanMeta?.fromScan) {
            appFeedback.showScan({
              kind: 'ok',
              title: t('inventory:receive.scanAdded', { name: displayName }),
            })
            if (!cameraOpenRef.current) {
              globalThis.setTimeout(() => {
                const targetField = cleanBatch
                  ? t('inventory:receive.columns.quantity')
                  : t('inventory:receive.columns.batch')
                const targetLabel =
                  `${displayName} ${targetField}`.toLowerCase()
                const inputs = Array.from(
                  document.querySelectorAll<HTMLInputElement>(
                    'input[aria-label]',
                  ),
                )
                const el = inputs.find(
                  (inp) =>
                    (inp.getAttribute('aria-label') ?? '').toLowerCase() ===
                    targetLabel,
                )
                el?.focus()
                el?.select()
              }, 30)
            }
          }
        }
        if (cameraOpenRef.current && scanMeta?.fromScan) {
          setCameraLineId(focusLineId)
          setCameraExpiredMsg(null)
          setCameraUnknownCode(null)
        }
        persistDraft(supplier, invoice, docDate, next)
        return next
      })
    },
    [supplier, invoice, docDate, persistDraft, t],
  )

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) {
          appFeedback.showScan({
            kind: 'bad',
            title: t('inventory:receive.scanBadCode'),
          })
          return
        }
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              setUnknownBarcode(event.code)
              setUnknownSearch('')
              if (cameraOpenRef.current) {
                setCameraUnknownCode(event.code)
                setCameraLineId(null)
                setCameraExpiredMsg(null)
              }
              appFeedback.showScan({
                kind: 'bad',
                title: t('inventory:receive.scanUnknown', {
                  code: event.code,
                }),
              })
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
                setCameraUnknownCode(null)
              }
              appFeedback.showScan({ kind: 'bad', title: msg })
              return
            }
            addProductLine(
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
              {
                fromScan: true,
                batchNumber: event.batchNumber,
                expiryDate: event.expiryDate,
              },
            )
          },
        )
      },
    })
  }, [clinicId, normalizedCode, addProductLine, t])

  const updateLine = (lineId: string, patch: Partial<ReceiveLineDraft>) => {
    setLines((prev) => {
      const next = prev.map((l) =>
        l.lineId === lineId ? { ...l, ...patch } : l,
      )
      persistDraft(supplier, invoice, docDate, next)
      return next
    })
  }

  const removeLine = (lineId: string) => {
    setLines((prev) => {
      const next = prev.filter((l) => l.lineId !== lineId)
      persistDraft(supplier, invoice, docDate, next)
      return next
    })
  }

  const lineValidation = (line: ReceiveLineDraft) => {
    const qty = Math.trunc(Number(line.qtyStr.replace(/\D+/g, '') || '0'))
    const batchMissing = !line.batchNumber.trim()
    const expParsed = parseExpiryMonthYear(line.expiryStr)
    const expError = !line.expiryStr.trim()
      ? t('inventory:receive.needed')
      : !expParsed.ok
        ? t('inventory:receive.badExpiry')
        : isExpiryPassed(expParsed.isoDate, todayIso)
          ? t('inventory:receive.passedExpiry')
          : null
    return {
      qty,
      qtyError: qty <= 0 ? t('inventory:receive.needed') : null,
      batchError: batchMissing ? t('inventory:receive.needed') : null,
      expError,
      expIso: expParsed.ok ? expParsed.isoDate : '',
    }
  }

  const futureDate = docDate > todayIso

  const handleSave = () => {
    if (!clinicId || lines.length === 0 || submitting) return
    setShowErrors(true)
    if (futureDate) {
      setFormError(t('inventory:receive.futureDateError'))
      return
    }
    const invalid = lines.some((l) => {
      const v = lineValidation(l)
      return Boolean(v.qtyError || v.batchError || v.expError)
    })
    if (invalid) {
      setFormError(t('inventory:receive.completeRed'))
      return
    }
    setFormError('')

    void runLocked(async () => {
      const docId = crypto.randomUUID()
      const payloadLines = lines.map((l) => {
        const v = lineValidation(l)
        const unit = l.units.find((u) => u.id === l.unitId) ?? l.units[0]
        const smallestQty = packsToSmallest(v.qty, unit.size)
        const costDigits = l.costStr.replace(/\D+/g, '')
        const hasCost = costDigits.length > 0
        const costVal = hasCost ? Math.trunc(Number(costDigits)) : null
        return {
          product_id: l.productId,
          batch_id: computeBatchId(
            clinicId,
            l.productId,
            l.batchNumber,
            v.expIso,
            false,
          ),
          movement_id: crypto.randomUUID(),
          batch_number: l.batchNumber.trim().toUpperCase(),
          expiry_date: v.expIso,
          quantity: smallestQty,
          unit_cost: costVal,
          cost_unit_name: hasCost ? unit.name : null,
          cost_unit_size: hasCost ? unit.size : null,
        }
      })

      await recordStockReceiveOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        clearDraftScreen: DRAFT_SCREEN,
        payload: {
          document_id: docId,
          supplier: supplier.trim() || null,
          supplier_invoice: invoice.trim() || null,
          doc_date: docDate,
          note: null,
          lines: payloadLines,
        },
      })

      appFeedback.showToast({
        message: t('inventory:receive.savedToast', { count: lines.length }),
      })
      navigate(hospitalPath(normalizedCode, 'stock'))
    })
  }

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

  const unknownProducts = useMemo<UnknownBarcodeProductChoice[]>(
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

  return (
    <>
      <WorkPage
        title={t('inventory:receive.title')}
        subtitle={t('inventory:receive.subtitle')}
        notice={
          dupDate ? (
            <Notice
              tone="warn"
              title={t('inventory:receive.duplicateWarn', {
                invoice: invoice.trim(),
                date: dupDate,
              })}
            />
          ) : undefined
        }
        controls={
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field
                label={t('inventory:receive.supplier')}
                value={supplier}
                onChange={(val) => {
                  setSupplier(val)
                  persistDraft(val, invoice, docDate, lines)
                }}
              />
              <Field
                label={t('inventory:receive.invoice')}
                value={invoice}
                onChange={(val) => {
                  setInvoice(val)
                  persistDraft(supplier, val, docDate, lines)
                }}
              />
              <Field
                label={t('inventory:receive.deliveryDate')}
                type="date"
                value={docDate}
                error={
                  futureDate
                    ? t('inventory:receive.futureDateError')
                    : undefined
                }
                onChange={(val) => {
                  setDocDateOverride(val)
                  persistDraft(supplier, invoice, val, lines)
                }}
              />
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Choice
                  ariaLabel={t('inventory:receive.modeLabel')}
                  value={inputMode}
                  onChange={(v) => {
                    const next = v as 'scan' | 'type'
                    setInputMode(next)
                    try {
                      localStorage.setItem(RECEIVE_MODE_STORAGE_KEY, next)
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  options={[
                    { value: 'scan', label: t('inventory:receive.modeScan') },
                    { value: 'type', label: t('inventory:receive.modeType') },
                  ]}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <CameraScanButton
                    label={t('inventory:camera.button')}
                    size="sm"
                    onClick={() => {
                      setCameraOpen((prev) => !prev)
                      setCameraLineId(null)
                      setCameraExpiredMsg(null)
                      setCameraUnknownCode(null)
                    }}
                  />
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => {
                      setNewProductBarcode(null)
                      setNewProductOpen(true)
                    }}
                  >
                    {t('inventory:receive.addNewProduct')}
                  </Button>
                </div>
              </div>
              <CameraScannerPanel
                open={cameraOpen}
                paused={Boolean(
                  cameraLineId || cameraExpiredMsg || cameraUnknownCode,
                )}
                onDetected={(raw) => {
                  submitExternalScan(raw)
                }}
                onClose={() => {
                  setCameraOpen(false)
                  setCameraLineId(null)
                  setCameraExpiredMsg(null)
                  setCameraUnknownCode(null)
                }}
                onNextBox={() => {
                  setCameraLineId(null)
                  setCameraExpiredMsg(null)
                  setCameraUnknownCode(null)
                }}
                onDone={() => {
                  setCameraOpen(false)
                  setCameraLineId(null)
                  setCameraExpiredMsg(null)
                  setCameraUnknownCode(null)
                }}
                labels={cameraLabels}
                result={
                  cameraExpiredMsg ? (
                    <Notice tone="bad" title={cameraExpiredMsg} />
                  ) : cameraUnknownCode ? (
                    <Notice
                      tone="warn"
                      title={t('inventory:camera.scanNotFound', {
                        code: cameraUnknownCode,
                      })}
                    />
                  ) : (
                    (() => {
                      const activeLine = lines.find(
                        (l) => l.lineId === cameraLineId,
                      )
                      if (!activeLine) return null
                      const parsedExp = activeLine.expiryStr
                        ? parseExpiryMonthYear(activeLine.expiryStr)
                        : null
                      const expired = Boolean(
                        parsedExp?.ok &&
                        isExpiryPassed(parsedExp.isoDate, todayIso),
                      )
                      return (
                        <div className="flex flex-col gap-2">
                          <BodyText weight="semibold">
                            {activeLine.name}
                          </BodyText>
                          {expired ? (
                            <Notice
                              tone="bad"
                              title={t('inventory:camera.expiredRefused')}
                            />
                          ) : null}
                          {activeLine.batchFromScan ||
                          activeLine.expiryFromScan ? (
                            <HelpText>
                              {t('inventory:receive.fromScanHint')}
                            </HelpText>
                          ) : null}
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <InlineSelect
                              ariaLabel={`${activeLine.name} ${t('inventory:receive.columns.unit')}`}
                              value={activeLine.unitId}
                              options={activeLine.units.map((u) => ({
                                value: u.id,
                                label:
                                  u.size > 1 ? `${u.name} (${u.size})` : u.name,
                              }))}
                              onChange={(val) =>
                                updateLine(activeLine.lineId, { unitId: val })
                              }
                            />
                            <Field
                              label={t('inventory:receive.columns.quantity')}
                              type="number-formatted"
                              autoFocus={Boolean(activeLine.batchNumber)}
                              value={activeLine.qtyStr}
                              onChange={(val) =>
                                updateLine(activeLine.lineId, {
                                  qtyStr: val.replace(/\D+/g, ''),
                                })
                              }
                            />
                            <Field
                              label={t('inventory:receive.columns.batch')}
                              autoFocus={!activeLine.batchNumber}
                              value={activeLine.batchNumber}
                              onChange={(val) =>
                                updateLine(activeLine.lineId, {
                                  batchNumber: val,
                                  batchFromScan: false,
                                })
                              }
                            />
                            <Field
                              label={t('inventory:receive.columns.expiry')}
                              placeholder={t('inventory:expiryPlaceholder')}
                              value={activeLine.expiryStr}
                              onChange={(val) =>
                                updateLine(activeLine.lineId, {
                                  expiryStr: val,
                                  expiryFromScan: false,
                                })
                              }
                            />
                            <Field
                              label={t('inventory:receive.columns.cost')}
                              type="number-formatted"
                              value={activeLine.costStr}
                              onChange={(val) =>
                                updateLine(activeLine.lineId, {
                                  costStr: val.replace(/\D+/g, ''),
                                })
                              }
                            />
                          </div>
                        </div>
                      )
                    })()
                  )
                }
              />
              {inputMode === 'scan' ? (
                <div className="flex min-h-11 items-center px-1">
                  <HelpText>{t('inventory:receive.scanHint')}</HelpText>
                </div>
              ) : (
                <SearchBox
                  label={t('inventory:receive.addProductLabel')}
                  placeholder={t('inventory:receive.addProductPlaceholder')}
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
              )}
            </div>
          </div>
        }
        panel={
          <SidePanel
            title={t('inventory:receive.summaryTitle')}
            facts={[
              {
                label: t('inventory:receive.products'),
                value: String(lines.length),
              },
            ]}
            actions={
              <div className="flex flex-col gap-2">
                {formError ? (
                  <ToneText tone="bad" size="base">
                    {formError}
                  </ToneText>
                ) : null}
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  disabled={submitting || lines.length === 0 || futureDate}
                  onClick={handleSave}
                >
                  {t('inventory:receive.save')}
                </Button>
                <Button
                  type="button"
                  variant="other"
                  shortcut="Esc"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'stock'))
                  }
                >
                  {t('inventory:receive.backToStock')}
                </Button>
              </div>
            }
          >
            <HelpText>{t('inventory:receive.rowHint')}</HelpText>
          </SidePanel>
        }
      >
        <SectionCard>
          {lines.length === 0 ? (
            <HelpText>{t('inventory:receive.addProductPlaceholder')}</HelpText>
          ) : (
            <div className="overflow-x-auto">
              <DataTable
                compact
                mobileCards
                rows={lines.map((l) => ({ ...l, id: l.lineId }))}
                columns={
                  [
                    {
                      key: 'product',
                      header: t('inventory:receive.columns.product'),
                      render: (line) => (
                        <div className="flex flex-col gap-0.5">
                          <BodyText weight="semibold">{line.name}</BodyText>
                          {line.batchFromScan || line.expiryFromScan ? (
                            <HelpText>
                              {t('inventory:receive.fromScanHint')}
                            </HelpText>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'unit',
                      header: t('inventory:receive.columns.unit'),
                      render: (line) => (
                        <InlineSelect
                          className="max-w-32"
                          ariaLabel={`${line.name} ${t('inventory:receive.columns.unit')}`}
                          value={line.unitId}
                          options={line.units.map((u) => ({
                            value: u.id,
                            label:
                              u.size > 1 &&
                              !new RegExp(`\\b${u.size}\\b`).test(u.name)
                                ? `${u.name} (${u.size})`
                                : u.name,
                          }))}
                          onChange={(val) =>
                            updateLine(line.lineId, { unitId: val })
                          }
                        />
                      ),
                    },
                    {
                      key: 'qty',
                      header: t('inventory:receive.columns.quantity'),
                      render: (line) => {
                        const v = lineValidation(line)
                        return (
                          <div className="flex flex-col gap-0.5">
                            <InlineTextInput
                              width="xs"
                              inputMode="numeric"
                              align="right"
                              ariaLabel={`${line.name} ${t('inventory:receive.columns.quantity')}`}
                              value={line.qtyStr}
                              onChange={(val) =>
                                updateLine(line.lineId, {
                                  qtyStr: val.replace(/\D+/g, ''),
                                })
                              }
                            />
                            {showErrors && v.qtyError ? (
                              <ToneText tone="bad">{v.qtyError}</ToneText>
                            ) : null}
                          </div>
                        )
                      },
                    },
                    {
                      key: 'batch',
                      header: t('inventory:receive.columns.batch'),
                      render: (line) => {
                        const v = lineValidation(line)
                        return (
                          <div className="flex flex-col gap-0.5">
                            <InlineTextInput
                              width="sm"
                              ariaLabel={`${line.name} ${t('inventory:receive.columns.batch')}`}
                              value={line.batchNumber}
                              onChange={(val) =>
                                updateLine(line.lineId, {
                                  batchNumber: val,
                                  batchFromScan: false,
                                })
                              }
                            />
                            {showErrors && v.batchError ? (
                              <ToneText tone="bad">{v.batchError}</ToneText>
                            ) : null}
                          </div>
                        )
                      },
                    },
                    {
                      key: 'expiry',
                      header: t('inventory:receive.columns.expiry'),
                      render: (line) => {
                        const v = lineValidation(line)
                        return (
                          <div className="flex flex-col gap-0.5">
                            <InlineTextInput
                              width="md"
                              placeholder={t('inventory:expiryPlaceholder')}
                              ariaLabel={`${line.name} ${t('inventory:receive.columns.expiry')}`}
                              value={line.expiryStr}
                              onChange={(val) =>
                                updateLine(line.lineId, {
                                  expiryStr: val,
                                  expiryFromScan: false,
                                })
                              }
                            />
                            {showErrors && v.expError ? (
                              <ToneText tone="bad">{v.expError}</ToneText>
                            ) : null}
                          </div>
                        )
                      },
                    },
                    {
                      key: 'cost',
                      header: t('inventory:receive.columns.cost'),
                      render: (line) => {
                        const unit =
                          line.units.find((u) => u.id === line.unitId) ??
                          line.units[0]
                        return (
                          <div className="flex flex-col gap-0.5">
                            <InlineTextInput
                              width="sm"
                              inputMode="numeric"
                              align="right"
                              ariaLabel={`${line.name} ${t('inventory:receive.columns.cost')}`}
                              value={line.costStr}
                              onChange={(val) =>
                                updateLine(line.lineId, {
                                  costStr: val.replace(/\D+/g, ''),
                                })
                              }
                            />
                            <HelpText>
                              {t('inventory:receive.forOneUnit', {
                                unit: unit?.name ?? '',
                              })}
                            </HelpText>
                          </div>
                        )
                      },
                    },
                    {
                      key: 'remove',
                      header: '',
                      align: 'right',
                      render: (line) => (
                        <RemoveRowButton
                          ariaLabel={t('common:actions.cancel')}
                          onClick={() => removeLine(line.lineId)}
                        />
                      ),
                    },
                  ] satisfies readonly DataTableColumn<
                    ReceiveLineDraft & { id: string }
                  >[]
                }
              />
            </div>
          )}
        </SectionCard>
      </WorkPage>

      <UnknownBarcodeDialog
        open={unknownBarcode !== null}
        barcode={unknownBarcode ?? ''}
        title={t('inventory:unknownBarcode.title')}
        barcodeLabel={t('inventory:unknownBarcode.barcodeLabel')}
        productLabel={t('inventory:unknownBarcode.productLabel')}
        productPlaceholder={t('inventory:unknownBarcode.productPlaceholder')}
        packLabel={t('inventory:unknownBarcode.packLabel')}
        cancelLabel={t('common:actions.cancel')}
        confirmLabel={t('inventory:unknownBarcode.confirm')}
        emptyText={t('inventory:emptyTitle')}
        searchQuery={unknownSearch}
        onSearchChange={setUnknownSearch}
        products={unknownProducts}
        submitting={submitting}
        extraAction={
          <Button
            type="button"
            variant="other"
            onClick={() => {
              const bc = unknownBarcode
              setUnknownBarcode(null)
              setNewProductBarcode(bc)
              setNewProductOpen(true)
            }}
          >
            {t('inventory:receive.addNewProduct')}
          </Button>
        }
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
          })
        }}
      />

      <AddNewProductDialog
        open={newProductOpen}
        onOpenChange={setNewProductOpen}
        hospitalCode={normalizedCode}
        clinicId={clinicId}
        staffId={staffId}
        deviceId={outletCtx?.activeDeviceId}
        barcode={newProductBarcode}
        initialName={inputMode === 'type' ? searchQuery.trim() : ''}
        onCreated={(prod, units) => {
          const preferred = units.find((u) => u.size > 1) ?? units[0]
          addProductLine(
            {
              product: prod,
              units,
              smallestUnit: units.find((u) => u.size === 1) ?? units[0] ?? null,
              storeQty: 0,
              pharmacyQty: 0,
              packSize: units.reduce((m, u) => Math.max(m, u.size), 1),
              pharmacyBatches: [],
            },
            preferred?.id,
          )
          appFeedback.showToast({
            message: t('inventory:newProduct.addedToast', { name: prod.name }),
          })
          setSearchQuery('')
        }}
        onUseExisting={(prod, units) => {
          const preferred = units.find((u) => u.size > 1) ?? units[0]
          addProductLine(
            {
              product: prod,
              units,
              smallestUnit: units.find((u) => u.size === 1) ?? units[0] ?? null,
              storeQty: 0,
              pharmacyQty: 0,
              packSize: units.reduce((m, u) => Math.max(m, u.size), 1),
              pharmacyBatches: [],
            },
            preferred?.id,
          )
          setSearchQuery('')
        }}
      />
    </>
  )
}
