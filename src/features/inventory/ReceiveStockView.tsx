import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { XIcon } from 'lucide-react'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { Notice } from '@/components/shared/Notice'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText } from '@/components/shared/Text'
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
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  isExpiryPassed,
  packsToSmallest,
  parseExpiryMonthYear,
} from '@/rules/stock'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { recordStockReceiveOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'stock.receive'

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
  const [docDate, setDocDate] = useState(todayIso)
  const [lines, setLines] = useState<ReceiveLineDraft[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [dupDate, setDupDate] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [showErrors, setShowErrors] = useState(false)
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const [unknownSearch, setUnknownSearch] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const draftLoadedRef = useRef('')
  useEffect(() => {
    if (!staffId || draftLoadedRef.current === staffId) return
    draftLoadedRef.current = staffId
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (!d) return
      if (typeof d.data.supplier === 'string') setSupplier(d.data.supplier)
      if (typeof d.data.invoice === 'string') setInvoice(d.data.invoice)
      if (typeof d.data.docDate === 'string') setDocDate(d.data.docDate)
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
    void findDuplicateDelivery(normalizedCode, supplier, invoice).then((hit) => {
      if (!cancelled) setDupDate(hit?.doc_date ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, supplier, invoice])

  const catalog = useProductCatalogSearch(normalizedCode, searchQuery, {
    limit: 12,
  })
  const unknownCatalog = useProductCatalogSearch(
    normalizedCode,
    unknownSearch,
    { limit: 10 },
  )

  const addProductLine = useCallback(
    (opt: StockCatalogProductOption, preferredUnitId?: string) => {
      if (opt.units.length === 0) return
      const chosen =
        opt.units.find((u) => u.id === preferredUnitId) ??
        opt.units.find((u) => u.size > 1) ??
        opt.units[0]
      const next: ReceiveLineDraft[] = [
        ...lines,
        {
          lineId: crypto.randomUUID(),
          productId: opt.product.id,
          name: [opt.product.name, opt.product.strength]
            .filter(Boolean)
            .join(' '),
          units: opt.units,
          unitId: chosen.id,
          qtyStr: '1',
          batchNumber: '',
          expiryStr: '',
          costStr: '',
        },
      ]
      setLines(next)
      persistDraft(supplier, invoice, docDate, next)
    },
    [lines, supplier, invoice, docDate, persistDraft],
  )

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              setUnknownBarcode(event.code)
              setUnknownSearch('')
              return
            }
            addProductLine(
              {
                product: hit.product,
                units: hit.units,
                smallestUnit: hit.unit,
                storeQty: 0,
                pharmacyQty: 0,
              },
              hit.unit.id,
            )
          },
        )
      },
    })
  }, [clinicId, normalizedCode, addProductLine])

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
                  setDocDate(val)
                  persistDraft(supplier, invoice, val, lines)
                }}
              />
            </div>
            <SearchBox
              label={t('inventory:receive.addProductLabel')}
              placeholder={t('inventory:receive.addProductPlaceholder')}
              value={searchQuery}
              onChange={setSearchQuery}
              results={searchResults}
              onSelect={(res) => {
                const found = catalog.find((c) => c.product.id === res.id)
                if (found) addProductLine(found)
              }}
              emptyText={t('inventory:emptyTitle')}
              autoFocus
            />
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
                  <BodyText className="text-bad">{formError}</BodyText>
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
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-ink-quiet">
                    <th className="p-2">
                      {t('inventory:receive.columns.product')}
                    </th>
                    <th className="p-2">
                      {t('inventory:receive.columns.unit')}
                    </th>
                    <th className="p-2">
                      {t('inventory:receive.columns.quantity')}
                    </th>
                    <th className="p-2">
                      {t('inventory:receive.columns.batch')}
                    </th>
                    <th className="p-2">
                      {t('inventory:receive.columns.expiry')}
                    </th>
                    <th className="p-2">
                      {t('inventory:receive.columns.cost')}
                    </th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const v = lineValidation(line)
                    const unit =
                      line.units.find((u) => u.id === line.unitId) ??
                      line.units[0]
                    return (
                      <tr
                        key={line.lineId}
                        className="border-b border-line align-top"
                      >
                        <td className="p-2 font-semibold text-ink">
                          {line.name}
                        </td>
                        <td className="p-2">
                          <select
                            aria-label={`${line.name} ${t('inventory:receive.columns.unit')}`}
                            value={line.unitId}
                            onChange={(e) =>
                              updateLine(line.lineId, {
                                unitId: e.target.value,
                              })
                            }
                            className="h-control-sm rounded-md border border-control bg-surface px-2 text-ink"
                          >
                            {line.units.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.size > 1 ? `${u.name} (${u.size})` : u.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`${line.name} ${t('inventory:receive.columns.quantity')}`}
                            value={line.qtyStr}
                            onChange={(e) =>
                              updateLine(line.lineId, {
                                qtyStr: e.target.value.replace(/\D+/g, ''),
                              })
                            }
                            className="h-control-sm w-20 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                          />
                          {showErrors && v.qtyError ? (
                            <div className="text-xs text-bad">{v.qtyError}</div>
                          ) : null}
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            aria-label={`${line.name} ${t('inventory:receive.columns.batch')}`}
                            value={line.batchNumber}
                            onChange={(e) =>
                              updateLine(line.lineId, {
                                batchNumber: e.target.value,
                              })
                            }
                            className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 text-ink"
                          />
                          {showErrors && v.batchError ? (
                            <div className="text-xs text-bad">
                              {v.batchError}
                            </div>
                          ) : null}
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            placeholder="MM/YYYY"
                            aria-label={`${line.name} ${t('inventory:receive.columns.expiry')}`}
                            value={line.expiryStr}
                            onChange={(e) =>
                              updateLine(line.lineId, {
                                expiryStr: e.target.value,
                              })
                            }
                            className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 tabular-nums text-ink"
                          />
                          {showErrors && v.expError ? (
                            <div className="text-xs text-bad">{v.expError}</div>
                          ) : null}
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`${line.name} ${t('inventory:receive.columns.cost')}`}
                            value={line.costStr}
                            onChange={(e) =>
                              updateLine(line.lineId, {
                                costStr: e.target.value.replace(/\D+/g, ''),
                              })
                            }
                            className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                          />
                          <HelpText>
                            {t('inventory:receive.forOneUnit', {
                              unit: unit?.name ?? '',
                            })}
                          </HelpText>
                        </td>
                        <td className="p-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('common:actions.cancel')}
                            onClick={() => removeLine(line.lineId)}
                          >
                            <XIcon />
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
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
    </>
  )
}
