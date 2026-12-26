import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import {
  CameraScanButton,
  CameraScannerPanel,
} from '@/components/shared/CameraScannerPanel'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import {
  InlineSelect,
  InlineTextInput,
} from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findProductUnitByBarcodeForStock,
  useCountStockData,
  useCountThisWeek,
} from '@/db/stock'
import { useCameraLabels } from '@/features/inventory/useCameraLabels'
import { formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { registerScannerClaim, submitExternalScan } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  formatBoxesAndPieces,
  formatExpiryMonthYear,
  parseExpiryMonthYear,
  type StockLocation,
} from '@/rules/stock'
import {
  COUNT_DIFF_REASONS,
  type CountDiffReason,
} from '@/sync/ops/stock.count'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordStockCountOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'stock.count'

type CountFilter = 'all' | 'different' | 'not_counted'

interface CountEntry {
  countedStr: string
  expectedAtType: number
  firstCountedStr?: string
  reason?: CountDiffReason | ''
}

interface ExtraBatchDraft {
  batchId: string
  productId: string
  productName: string
  batchNumber: string
  expiryDate: string
  countedStr: string
  firstCountedStr?: string
  reason?: CountDiffReason | ''
}

export function CountStockView() {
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
  const syncSnap = useSyncSnapshot(normalizedCode)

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

  const [location, setLocation] = useState<StockLocation>('store')
  const [filter, setFilter] = useState<CountFilter>('all')
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [counts, setCounts] = useState<Record<string, CountEntry>>({})
  const [extras, setExtras] = useState<ExtraBatchDraft[]>([])
  const [addBatchFor, setAddBatchFor] = useState<{
    productId: string
    productName: string
  } | null>(null)
  const [newBatchNum, setNewBatchNum] = useState('')
  const [newBatchExp, setNewBatchExp] = useState('')
  const [newBatchErr, setNewBatchErr] = useState('')
  const [compared, setCompared] = useState(false)
  const [compareError, setCompareError] = useState('')
  const cameraLabels = useCameraLabels()
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraProductId, setCameraProductId] = useState<string | null>(null)
  const [cameraNotFoundCode, setCameraNotFoundCode] = useState<string | null>(
    null,
  )
  const cameraOpenRef = useRef(false)
  useEffect(() => {
    cameraOpenRef.current = cameraOpen
  }, [cameraOpen])
  const { submitting, runLocked } = useSubmitLock()

  const data = useCountStockData(normalizedCode, location)
  const countThisWeek = useCountThisWeek(normalizedCode, clinicId, location)

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              if (cameraOpenRef.current) {
                setCameraNotFoundCode(event.code)
                setCameraProductId(null)
              }
              appFeedback.showScan({
                kind: 'bad',
                title: t('inventory:camera.scanNotFound', {
                  code: event.code,
                }),
              })
              return
            }
            const label = [hit.product.name, hit.product.strength]
              .filter(Boolean)
              .join(' ')
            setQuery(hit.product.name)
            if (cameraOpenRef.current) {
              setCameraNotFoundCode(null)
              setCameraProductId(hit.product.id)
            }
            appFeedback.showScan({ kind: 'ok', title: label })
          },
        )
      },
    })
  }, [clinicId, normalizedCode, t])

  const draftLoadedRef = useRef('')
  useEffect(() => {
    if (!staffId || draftLoadedRef.current === staffId) return
    draftLoadedRef.current = staffId
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (!d) return
      if (d.data.location === 'store' || d.data.location === 'pharmacy') {
        setLocation(d.data.location)
      }
      if (typeof d.data.note === 'string') setNote(d.data.note)
      if (d.data.counts && typeof d.data.counts === 'object') {
        setCounts(d.data.counts as Record<string, CountEntry>)
      }
      if (Array.isArray(d.data.extras)) {
        setExtras(d.data.extras as ExtraBatchDraft[])
      }
      if (d.data.compared === true) {
        setCompared(true)
      }
    })
  }, [normalizedCode, staffId])

  const persistDraft = useCallback(
    (
      nextLoc: StockLocation,
      nextNote: string,
      nextCounts: Record<string, CountEntry>,
      nextExtras: ExtraBatchDraft[],
      nextCompared = compared,
    ) => {
      if (!staffId) return
      if (
        Object.keys(nextCounts).length === 0 &&
        nextExtras.length === 0 &&
        !nextNote
      ) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          location: nextLoc,
          note: nextNote,
          counts: nextCounts,
          extras: nextExtras,
          compared: nextCompared,
        })
      }
    },
    [normalizedCode, staffId, compared],
  )

  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true
  const hasPendingOps = (syncSnap.waitingCount ?? 0) > 0
  const canSaveOnline = isOnline && !hasPendingOps

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = (data ?? []).map((r) => {
      const entry = counts[r.batch.id]
      const hasValue = entry !== undefined && entry.countedStr !== ''
      const counted = hasValue
        ? Math.trunc(Number(entry.countedStr.replace(/\D+/g, '')))
        : null
      const diff = counted === null ? null : counted - r.appQty
      const changedMeanwhile =
        hasValue && entry.expectedAtType !== r.appQty
          ? r.appQty - entry.expectedAtType
          : 0
      const isRowCompared =
        compared &&
        entry !== undefined &&
        entry.firstCountedStr !== undefined &&
        entry.firstCountedStr !== ''
      return {
        ...r,
        countedStr: entry?.countedStr ?? '',
        firstCountedStr: entry?.firstCountedStr,
        isRowCompared,
        reason: entry?.reason ?? '',
        counted,
        diff: isRowCompared ? diff : null,
        changedMeanwhile: isRowCompared ? changedMeanwhile : 0,
      }
    })
    return base.filter((r) => {
      if (q) {
        const hay =
          `${r.product.name} ${r.product.strength ?? ''} ${r.batch.batch_number ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (filter === 'different') return r.diff !== null && r.diff !== 0
      if (filter === 'not_counted') return r.counted === null
      return true
    })
  }, [data, query, counts, filter])

  const allEntries = useMemo(() => {
    const countedIds = Object.keys(counts).filter(
      (k) => counts[k].countedStr !== '',
    )
    const diffCount =
      (data ?? []).filter((r) => {
        const e = counts[r.batch.id]
        if (!e || e.countedStr === '') return false
        return Math.trunc(Number(e.countedStr)) !== r.appQty
      }).length +
      extras.filter((ex) => ex.countedStr !== '' && Number(ex.countedStr) !== 0)
        .length
    const totalCount = (data?.length ?? 0) + extras.length
    return {
      counted:
        countedIds.length + extras.filter((e) => e.countedStr !== '').length,
      different: diffCount,
      notCounted: Math.max(0, totalCount - countedIds.length - extras.length),
    }
  }, [data, counts, extras])

  const handleCompare = () => {
    const lockedCounts: Record<string, CountEntry> = {}
    for (const [k, v] of Object.entries(counts)) {
      lockedCounts[k] = {
        ...v,
        firstCountedStr:
          v.firstCountedStr !== undefined ? v.firstCountedStr : v.countedStr,
      }
    }
    const lockedExtras = extras.map((ex) => ({
      ...ex,
      firstCountedStr:
        ex.firstCountedStr !== undefined ? ex.firstCountedStr : ex.countedStr,
    }))
    setCounts(lockedCounts)
    setExtras(lockedExtras)
    setCompared(true)
    setCompareError('')
    persistDraft(location, note, lockedCounts, lockedExtras, true)
  }

  const missingReasonCount = useMemo(() => {
    if (!compared) return 0
    let missing = 0
    for (const r of data ?? []) {
      const e = counts[r.batch.id]
      if (!e || e.countedStr === '') continue
      const diff = Math.trunc(Number(e.countedStr)) - r.appQty
      if (diff !== 0 && !e.reason) missing += 1
    }
    for (const ex of extras) {
      if (ex.countedStr === '') continue
      if (Math.trunc(Number(ex.countedStr)) !== 0 && !ex.reason) missing += 1
    }
    return missing
  }, [compared, data, counts, extras])

  const handleSaveCount = () => {
    if (!clinicId || !canSaveOnline || submitting || !compared) return
    if (missingReasonCount > 0) {
      setCompareError(t('inventory:blindCount.reasonRequired'))
      return
    }
    setCompareError('')
    const lines: {
      product_id: string
      batch_id: string
      movement_id: string
      line_id: string
      expected_quantity: number
      first_counted_quantity: number
      counted_quantity: number
      reason: CountDiffReason | null
      batch_number: string | null
      expiry_date: string | null
      is_not_known: boolean
    }[] = []

    for (const r of data ?? []) {
      const e = counts[r.batch.id]
      if (!e || e.countedStr === '') continue
      const counted = Math.trunc(Number(e.countedStr.replace(/\D+/g, '')))
      const firstCounted = Math.trunc(
        Number((e.firstCountedStr ?? e.countedStr).replace(/\D+/g, '')),
      )
      const diff = counted - r.appQty
      lines.push({
        product_id: r.product.id,
        batch_id: r.batch.id,
        movement_id: crypto.randomUUID(),
        line_id: crypto.randomUUID(),
        expected_quantity: r.appQty,
        first_counted_quantity: firstCounted,
        counted_quantity: counted,
        reason: diff !== 0 && e.reason ? e.reason : null,
        batch_number: r.batch.batch_number ?? null,
        expiry_date: r.batch.expiry_date ?? null,
        is_not_known: Boolean(r.batch.is_not_known),
      })
    }

    for (const ex of extras) {
      if (ex.countedStr === '') continue
      const counted = Math.trunc(Number(ex.countedStr.replace(/\D+/g, '')))
      const firstCounted = Math.trunc(
        Number((ex.firstCountedStr ?? ex.countedStr).replace(/\D+/g, '')),
      )
      lines.push({
        product_id: ex.productId,
        batch_id: ex.batchId,
        movement_id: crypto.randomUUID(),
        line_id: crypto.randomUUID(),
        expected_quantity: 0,
        first_counted_quantity: firstCounted,
        counted_quantity: counted,
        reason: counted !== 0 && ex.reason ? ex.reason : null,
        batch_number: ex.batchNumber,
        expiry_date: ex.expiryDate,
        is_not_known: false,
      })
    }

    if (lines.length === 0) return

    void runLocked(async () => {
      await recordStockCountOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        clearDraftScreen: DRAFT_SCREEN,
        payload: {
          document_id: crypto.randomUUID(),
          location,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
          note: note.trim() || null,
          lines,
        },
      })
      const diffs = lines.filter(
        (l) => l.counted_quantity !== l.expected_quantity,
      ).length
      appFeedback.showToast({
        message: t('inventory:count.savedToast', { count: diffs }),
      })
      navigate(hospitalPath(normalizedCode, 'stock'))
    })
  }

  const handleAddBatchConfirm = (e: React.FormEvent) => {
    e.preventDefault()
    if (!addBatchFor || !clinicId) return
    const num = newBatchNum.trim().toUpperCase()
    const parsedExp = parseExpiryMonthYear(newBatchExp)
    if (!num) {
      setNewBatchErr(t('inventory:receive.needed'))
      return
    }
    if (!parsedExp.ok) {
      setNewBatchErr(t('inventory:receive.badExpiry'))
      return
    }
    setNewBatchErr('')
    const batchId = computeBatchId(
      clinicId,
      addBatchFor.productId,
      num,
      parsedExp.isoDate,
      false,
    )
    const nextExtras: ExtraBatchDraft[] = [
      ...extras,
      {
        batchId,
        productId: addBatchFor.productId,
        productName: addBatchFor.productName,
        batchNumber: num,
        expiryDate: parsedExp.isoDate,
        countedStr: '',
      },
    ]
    setExtras(nextExtras)
    persistDraft(location, note, counts, nextExtras)
    setAddBatchFor(null)
    setNewBatchNum('')
    setNewBatchExp('')
  }

  if (!data) {
    return <LoadingRows rows={6} />
  }

  return (
    <>
      <WorkPage
        title={t('inventory:count.title')}
        notice={
          !canSaveOnline ? (
            <Notice tone="warn" title={t('inventory:count.offlineNotice')} />
          ) : undefined
        }
        controls={
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <HelpText>{t('inventory:count.whereLabel')}</HelpText>
              <Choice
                ariaLabel={t('inventory:count.whereLabel')}
                value={location}
                onChange={(v) => {
                  const nl = v as StockLocation
                  setLocation(nl)
                  persistDraft(nl, note, counts, extras)
                }}
                options={[
                  { value: 'store', label: t('inventory:count.mainStore') },
                  { value: 'pharmacy', label: t('inventory:count.pharmacy') },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-52 flex-1">
                <SearchBox
                  label={t('inventory:count.searchLabel')}
                  placeholder={t('inventory:count.searchPlaceholder')}
                  value={query}
                  onChange={setQuery}
                  results={[]}
                  onSelect={() => undefined}
                  emptyText={t('inventory:emptyTitle')}
                  clearOnSelect={false}
                />
              </div>
              <CameraScanButton
                label={t('inventory:camera.button')}
                onClick={() => {
                  setCameraOpen((prev) => !prev)
                  setCameraProductId(null)
                  setCameraNotFoundCode(null)
                }}
              />
            </div>
            <CameraScannerPanel
              open={cameraOpen}
              paused={Boolean(cameraProductId || cameraNotFoundCode)}
              onDetected={(raw) => {
                submitExternalScan(raw)
              }}
              onClose={() => {
                setCameraOpen(false)
                setCameraProductId(null)
                setCameraNotFoundCode(null)
              }}
              onNextBox={() => {
                setCameraProductId(null)
                setCameraNotFoundCode(null)
              }}
              onDone={() => {
                setCameraOpen(false)
                setCameraProductId(null)
                setCameraNotFoundCode(null)
              }}
              labels={cameraLabels}
              result={
                cameraNotFoundCode ? (
                  <Notice
                    tone="warn"
                    title={t('inventory:camera.scanNotFound', {
                      code: cameraNotFoundCode,
                    })}
                  />
                ) : cameraProductId ? (
                  (() => {
                    const productBatches = (data ?? []).filter(
                      (r) => r.product.id === cameraProductId,
                    )
                    if (productBatches.length === 0) return null
                    const first = productBatches[0]
                    return (
                      <div className="flex flex-col gap-2">
                        <BodyText weight="semibold">
                          {[first.product.name, first.product.strength]
                            .filter(Boolean)
                            .join(' ')}
                        </BodyText>
                        {productBatches.map((b) => {
                          const cur = counts[b.batch.id]?.countedStr ?? ''
                          const bLabel = b.batch.is_not_known
                            ? t('inventory:product.notKnown')
                            : [
                                b.batch.batch_number,
                                b.batch.expiry_date
                                  ? formatExpiryMonthYear(b.batch.expiry_date)
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(', ')
                          return (
                            <div
                              key={b.batch.id}
                              className="flex flex-wrap items-center justify-between gap-2"
                            >
                              <HelpText>{bLabel || '—'}</HelpText>
                              <InlineTextInput
                                width="sm"
                                inputMode="numeric"
                                align="right"
                                ariaLabel={`${first.product.name} ${bLabel}`}
                                value={cur}
                                onChange={(val) => {
                                  const clean = val.replace(/\D+/g, '')
                                  const nextCounts = { ...counts }
                                  if (clean === '') {
                                    delete nextCounts[b.batch.id]
                                  } else {
                                    nextCounts[b.batch.id] = {
                                      countedStr: clean,
                                      expectedAtType: b.appQty,
                                    }
                                  }
                                  setCounts(nextCounts)
                                  persistDraft(
                                    location,
                                    note,
                                    nextCounts,
                                    extras,
                                  )
                                }}
                              />
                            </div>
                          )
                        })}
                      </div>
                    )
                  })()
                ) : null
              }
            />
            <Choice
              ariaLabel={t('inventory:count.title')}
              value={filter}
              onChange={(v) => setFilter(v as CountFilter)}
              options={[
                { value: 'all', label: t('inventory:count.filters.all') },
                ...(compared
                  ? [
                      {
                        value: 'different',
                        label: `${t('inventory:count.filters.different')} ${allEntries.different}`,
                      },
                    ]
                  : []),
                {
                  value: 'not_counted',
                  label: `${t('inventory:count.filters.notCounted')} ${allEntries.notCounted}`,
                },
              ]}
            />
            {countThisWeek && countThisWeek.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <HelpText>{t('inventory:blindCount.thisWeekTitle')}:</HelpText>
                {countThisWeek.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => setQuery(item.name)}
                  >
                    {item.name}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        }
        panel={
          <SidePanel
            title={t('inventory:count.summaryTitle')}
            facts={[
              {
                label: t('inventory:count.counted'),
                value: String(allEntries.counted),
              },
              ...(compared
                ? [
                    {
                      label: t('inventory:count.different'),
                      value: String(allEntries.different),
                    },
                  ]
                : []),
              {
                label: t('inventory:count.notCountedYet'),
                value: String(allEntries.notCounted),
              },
            ]}
            warnings={
              compareError ? (
                <Notice tone="bad" title={compareError} />
              ) : undefined
            }
            actions={
              <div className="flex flex-col gap-2">
                {!compared ? (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    disabled={allEntries.counted === 0}
                    onClick={handleCompare}
                  >
                    {t('inventory:blindCount.compare')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="main"
                    size="lg"
                    disabled={
                      submitting ||
                      !canSaveOnline ||
                      allEntries.counted === 0 ||
                      missingReasonCount > 0
                    }
                    onClick={handleSaveCount}
                  >
                    {t('inventory:count.save')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="other"
                  shortcut="Esc"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'stock'))
                  }
                >
                  {t('inventory:count.backToStock')}
                </Button>
              </div>
            }
          >
            <HelpText>{t('inventory:count.summaryHint')}</HelpText>
            <Field
              label={t('inventory:count.noteOptional')}
              value={note}
              onChange={(val) => {
                setNote(val)
                persistDraft(location, val, counts, extras)
              }}
              maxLength={240}
            />
          </SidePanel>
        }
      >
        <SectionCard>
          <DataTable
            mobileCards
            rows={[
              ...rows.map((r) => ({
                id: r.batch.id,
                isExtra: false as const,
                productId: r.product.id,
                productName: [r.product.name, r.product.strength]
                  .filter(Boolean)
                  .join(' '),
                shortName: r.product.name,
                subtitle: r.batch.is_not_known
                  ? t('inventory:product.notKnown')
                  : [
                      r.batch.batch_number,
                      r.batch.expiry_date
                        ? formatExpiryMonthYear(r.batch.expiry_date)
                        : '',
                    ]
                      .filter(Boolean)
                      .join(', '),
                changedMeanwhile: r.changedMeanwhile,
                appQty: r.appQty,
                packSize: r.packSize,
                countedStr: r.countedStr,
                firstCountedStr: r.firstCountedStr,
                isRowCompared: r.isRowCompared,
                reason: r.reason,
                diff: r.diff,
              })),
              ...extras.map((ex) => {
                const counted =
                  ex.countedStr === ''
                    ? null
                    : Math.trunc(Number(ex.countedStr))
                const isRowCompared =
                  compared &&
                  ex.firstCountedStr !== undefined &&
                  ex.firstCountedStr !== ''
                return {
                  id: ex.batchId,
                  isExtra: true as const,
                  productId: ex.productId,
                  productName: ex.productName,
                  shortName: ex.productName,
                  subtitle: `${ex.batchNumber}, ${formatExpiryMonthYear(ex.expiryDate)}`,
                  changedMeanwhile: 0,
                  appQty: 0,
                  packSize: 1,
                  countedStr: ex.countedStr,
                  firstCountedStr: ex.firstCountedStr,
                  isRowCompared,
                  reason: ex.reason ?? '',
                  diff:
                    isRowCompared && counted !== null && counted > 0
                      ? counted
                      : null,
                }
              }),
            ]}
            columns={
              [
                {
                  key: 'product',
                  header: t('inventory:count.columns.product'),
                  render: (r) => (
                    <div className="flex flex-col gap-0.5">
                      <BodyText weight="semibold">{r.productName}</BodyText>
                      <HelpText>{r.subtitle}</HelpText>
                      {r.changedMeanwhile !== 0 ? (
                        <ToneText tone="warn">
                          {t('inventory:count.changedMeanwhile', {
                            diff: `${r.changedMeanwhile > 0 ? '+' : ''}${r.changedMeanwhile}`,
                          })}
                        </ToneText>
                      ) : null}
                    </div>
                  ),
                },
                ...(compared
                  ? ([
                      {
                        key: 'appSays',
                        header: t('inventory:count.columns.appSays'),
                        align: 'right' as const,
                        render: (r: {
                          appQty: number
                          packSize: number
                          isRowCompared: boolean
                          countedStr: string
                          id: string
                          isExtra: boolean
                        }) => {
                          if (!r.isRowCompared) {
                            return r.countedStr !== '' ? (
                              <Button
                                type="button"
                                variant="other"
                                size="sm"
                                onClick={() => {
                                  if (r.isExtra) {
                                    const nextEx = extras.map((x) =>
                                      x.batchId === r.id
                                        ? {
                                            ...x,
                                            firstCountedStr: x.countedStr,
                                          }
                                        : x,
                                    )
                                    setExtras(nextEx)
                                    persistDraft(location, note, counts, nextEx)
                                  } else {
                                    const next = { ...counts }
                                    const prevEntry = next[r.id]
                                    if (!prevEntry) return
                                    next[r.id] = {
                                      ...prevEntry,
                                      firstCountedStr: prevEntry.countedStr,
                                    }
                                    setCounts(next)
                                    persistDraft(location, note, next, extras)
                                  }
                                }}
                              >
                                {t('inventory:blindCount.compare')}
                              </Button>
                            ) : (
                              <HelpText>—</HelpText>
                            )
                          }
                          return (
                            <div className="flex flex-col items-end">
                              <BodyText numeric>
                                {formatInteger(r.appQty, lang)}
                              </BodyText>
                              {r.packSize > 1 ? (
                                <HelpText>
                                  {formatBoxesAndPieces(r.appQty, r.packSize, {
                                    box: t('inventory:units.box'),
                                    boxes: t('inventory:units.boxes'),
                                  })}
                                </HelpText>
                              ) : null}
                            </div>
                          )
                        },
                      },
                    ] as const)
                  : []),
                {
                  key: 'counted',
                  header: t('inventory:count.columns.counted'),
                  align: 'right',
                  render: (r) => {
                    const updateTotal = (digits: string) => {
                      if (r.isExtra) {
                        const nextEx = extras.map((x) =>
                          x.batchId === r.id
                            ? {
                                ...x,
                                countedStr: digits,
                                firstCountedStr: x.firstCountedStr,
                              }
                            : x,
                        )
                        setExtras(nextEx)
                        persistDraft(location, note, counts, nextEx)
                      } else {
                        const next = { ...counts }
                        if (digits === '' && !compared) delete next[r.id]
                        else {
                          const prevEntry = next[r.id]
                          next[r.id] = {
                            countedStr: digits,
                            expectedAtType:
                              prevEntry?.expectedAtType ?? r.appQty,
                            firstCountedStr: prevEntry?.firstCountedStr,
                            reason: prevEntry?.reason ?? '',
                          }
                        }
                        setCounts(next)
                        persistDraft(location, note, next, extras)
                      }
                    }

                    if (!r.isExtra && r.packSize > 1) {
                      const hasVal = r.countedStr !== ''
                      const totalNum = hasVal
                        ? Math.trunc(Number(r.countedStr))
                        : 0
                      const boxesVal = hasVal
                        ? String(Math.floor(totalNum / r.packSize))
                        : ''
                      const piecesVal = hasVal
                        ? String(totalNum % r.packSize)
                        : ''
                      return (
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <div className="flex items-center gap-1">
                            <InlineTextInput
                              width="sm"
                              inputMode="numeric"
                              align="right"
                              ariaLabel={`${r.shortName} ${t('inventory:units.boxes')}`}
                              value={boxesVal}
                              onChange={(val) => {
                                const bStr = val.replace(/\D+/g, '')
                                if (bStr === '' && piecesVal === '') {
                                  updateTotal('')
                                  return
                                }
                                const b = Math.trunc(Number(bStr || '0'))
                                const p = Math.trunc(Number(piecesVal || '0'))
                                updateTotal(String(b * r.packSize + p))
                              }}
                            />
                            <HelpText>{t('inventory:units.boxes')}</HelpText>
                          </div>
                          <HelpText>+</HelpText>
                          <div className="flex items-center gap-1">
                            <InlineTextInput
                              width="sm"
                              inputMode="numeric"
                              align="right"
                              ariaLabel={`${r.shortName} ${t('inventory:units.pieces')}`}
                              value={piecesVal}
                              onChange={(val) => {
                                const pStr = val.replace(/\D+/g, '')
                                if (boxesVal === '' && pStr === '') {
                                  updateTotal('')
                                  return
                                }
                                const b = Math.trunc(Number(boxesVal || '0'))
                                const p = Math.trunc(Number(pStr || '0'))
                                updateTotal(String(b * r.packSize + p))
                              }}
                            />
                            <HelpText>{t('inventory:units.pieces')}</HelpText>
                          </div>
                        </div>
                      )
                    }

                    return (
                      <InlineTextInput
                        width="md"
                        inputMode="numeric"
                        align="right"
                        ariaLabel={`${r.shortName} ${t('inventory:count.columns.counted')}`}
                        value={r.countedStr}
                        onChange={(val) => {
                          updateTotal(val.replace(/\D+/g, ''))
                        }}
                      />
                    )
                  },
                },
                ...(compared
                  ? ([
                      {
                        key: 'difference',
                        header: t('inventory:count.columns.difference'),
                        align: 'right' as const,
                        render: (r: {
                          id: string
                          isExtra: boolean
                          shortName: string
                          reason: CountDiffReason | ''
                          diff: number | null
                        }) => {
                          if (r.diff === null) return null
                          if (r.diff === 0) {
                            return (
                              <ToneText tone="ok">
                                {t('inventory:blindCount.right')}
                              </ToneText>
                            )
                          }
                          return (
                            <div className="flex flex-col items-end gap-1">
                              <ToneText
                                tone={r.diff < 0 ? 'bad' : 'warn'}
                                numeric
                              >
                                {r.diff > 0 ? `+${r.diff}` : r.diff}
                              </ToneText>
                              <HelpText>
                                {t('inventory:blindCount.recountPrompt')}
                              </HelpText>
                              <InlineSelect
                                ariaLabel={`${r.shortName} ${t('inventory:blindCount.chooseReason')}`}
                                value={r.reason}
                                options={[
                                  {
                                    value: '',
                                    label: t(
                                      'inventory:blindCount.chooseReason',
                                    ),
                                  },
                                  ...COUNT_DIFF_REASONS.map((rc) => ({
                                    value: rc,
                                    label: t(
                                      `inventory:blindCount.reasons.${rc}`,
                                    ),
                                  })),
                                ]}
                                onChange={(val) => {
                                  const nextReason = val as CountDiffReason | ''
                                  if (r.isExtra) {
                                    const nextEx = extras.map((x) =>
                                      x.batchId === r.id
                                        ? { ...x, reason: nextReason }
                                        : x,
                                    )
                                    setExtras(nextEx)
                                    persistDraft(location, note, counts, nextEx)
                                  } else {
                                    const next = { ...counts }
                                    const prev = next[r.id]
                                    if (!prev) return
                                    next[r.id] = {
                                      ...prev,
                                      reason: nextReason,
                                    }
                                    setCounts(next)
                                    persistDraft(location, note, next, extras)
                                  }
                                }}
                              />
                            </div>
                          )
                        },
                      },
                    ] as const)
                  : []),
                {
                  key: 'add',
                  header: '',
                  align: 'right',
                  render: (r) =>
                    r.isExtra ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setAddBatchFor({
                            productId: r.productId,
                            productName: r.shortName,
                          })
                        }
                      >
                        {t('inventory:count.addBatch')}
                      </Button>
                    ),
                },
              ] satisfies readonly DataTableColumn<{
                id: string
                isExtra: boolean
                productId: string
                productName: string
                shortName: string
                subtitle: string
                changedMeanwhile: number
                appQty: number
                packSize: number
                countedStr: string
                firstCountedStr?: string
                isRowCompared: boolean
                reason: CountDiffReason | ''
                diff: number | null
              }>[]
            }
          />
        </SectionCard>
      </WorkPage>

      <Dialog
        open={addBatchFor !== null}
        onOpenChange={(open) => {
          if (!open) setAddBatchFor(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('inventory:count.addBatchTitle', {
                name: addBatchFor?.productName ?? '',
              })}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={handleAddBatchConfirm}
          >
            <Field
              label={t('inventory:count.batchNumber')}
              value={newBatchNum}
              onChange={setNewBatchNum}
              autoFocus
            />
            <Field
              label={t('inventory:count.expiry')}
              placeholder={t('inventory:expiryPlaceholder')}
              value={newBatchExp}
              onChange={setNewBatchExp}
            />
            {newBatchErr ? (
              <ToneText tone="bad" size="base">
                {newBatchErr}
              </ToneText>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setAddBatchFor(null)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="main">
                {t('inventory:count.addBatchConfirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
