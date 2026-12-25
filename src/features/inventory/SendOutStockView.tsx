import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { XIcon } from 'lucide-react'
import { Choice } from '@/components/shared/Choice'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findProductUnitByBarcodeForStock,
  getLiveBatchCandidatesForProduct,
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import type { ProductUnitRecord } from '@/db/types'
import { formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeNotKnownBatchId,
  formatExpiryMonthYear,
  packsToSmallest,
  selectBatchesForOutflow,
  type BatchStockCandidate,
  type StockDepartment,
} from '@/rules/stock'
import { recordStockGiveOp, recordStockTransferOp } from '@/sync/stockApply'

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
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<SendOutLineDraft[]>([])
  const [batchMap, setBatchMap] = useState<
    Record<string, BatchStockCandidate[]>
  >({})
  const [searchQuery, setSearchQuery] = useState('')
  const [countLowerOpen, setCountLowerOpen] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const sourceLoc = target === 'to_store' ? 'pharmacy' : 'store'

  const draftLoadedRef = useRef('')
  useEffect(() => {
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

  const catalog = useProductCatalogSearch(normalizedCode, searchQuery, {
    limit: 12,
  })

  const addProductLine = useCallback(
    (opt: StockCatalogProductOption, preferredUnitId?: string) => {
      if (opt.units.length === 0) return
      const chosen =
        opt.units.find((u) => u.id === preferredUnitId) ??
        opt.units.find((u) => u.size > 1) ??
        opt.units[0]
      setLines((prev) => {
        const next: SendOutLineDraft[] = [
          ...prev,
          {
            lineId: crypto.randomUUID(),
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
            if (!hit) return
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
                <HelpText>{t('inventory:sendOut.deptHint')}</HelpText>
              ) : null}
            </div>

            <SearchBox
              label={t('inventory:sendOut.addProductLabel')}
              placeholder={t('inventory:sendOut.addProductPlaceholder')}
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
            title={t('inventory:sendOut.summaryTitle')}
            facts={[
              {
                label: t('inventory:sendOut.to'),
                value: target
                  ? t(`inventory:sendOut.places.${target}`)
                  : '—',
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
                  disabled={submitting || !target || lines.length === 0}
                  onClick={handleConfirm}
                >
                  {confirmLabel}
                </Button>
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
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-ink-quiet">
                    <th className="p-2">
                      {t('inventory:sendOut.columns.product')}
                    </th>
                    <th className="p-2 text-right">
                      {t('inventory:sendOut.columns.inStore')}
                    </th>
                    <th className="p-2 text-right">
                      {t('inventory:sendOut.columns.inPharmacy')}
                    </th>
                    <th className="p-2">
                      {t('inventory:sendOut.columns.unit')}
                    </th>
                    <th className="p-2 text-right">
                      {t('inventory:sendOut.columns.quantity')}
                    </th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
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
                      <tr
                        key={line.lineId}
                        className="border-b border-line align-middle"
                      >
                        <td className="p-2">
                          <div className="font-semibold text-ink">
                            {line.name}
                          </div>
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
                        </td>
                        <td className="p-2 text-right tabular-nums">
                          {formatInteger(line.storeQty, lang)}
                        </td>
                        <td className="p-2 text-right tabular-nums">
                          {formatInteger(line.pharmacyQty, lang)}
                        </td>
                        <td className="p-2">
                          <select
                            aria-label={`${line.name} ${t('inventory:sendOut.columns.unit')}`}
                            value={line.unitId}
                            onChange={(e) => {
                              const next = lines.map((x) =>
                                x.lineId === line.lineId
                                  ? { ...x, unitId: e.target.value }
                                  : x,
                              )
                              setLines(next)
                              persistDraft(target, note, next)
                            }}
                            className="h-control-sm rounded-md border border-control bg-surface px-2 text-ink"
                          >
                            {line.units.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.size > 1 ? `${u.name} (${u.size})` : u.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2 text-right">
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
                        </td>
                        <td className="p-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('common:actions.cancel')}
                            onClick={() => {
                              const next = lines.filter(
                                (x) => x.lineId !== line.lineId,
                              )
                              setLines(next)
                              persistDraft(target, note, next)
                            }}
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
    </>
  )
}
