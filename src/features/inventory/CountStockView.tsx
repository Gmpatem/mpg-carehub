import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText } from '@/components/shared/Text'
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
import { useCountStockData } from '@/db/stock'
import { formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  formatExpiryMonthYear,
  formatSmallestAsPacks,
  parseExpiryMonthYear,
  type StockLocation,
} from '@/rules/stock'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordStockCountOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'stock.count'

type CountFilter = 'all' | 'different' | 'not_counted'

interface CountEntry {
  countedStr: string
  expectedAtType: number
}

interface ExtraBatchDraft {
  batchId: string
  productId: string
  productName: string
  batchNumber: string
  expiryDate: string
  countedStr: string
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
  const { submitting, runLocked } = useSubmitLock()

  const data = useCountStockData(normalizedCode, location)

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
    })
  }, [normalizedCode, staffId])

  const persistDraft = useCallback(
    (
      nextLoc: StockLocation,
      nextNote: string,
      nextCounts: Record<string, CountEntry>,
      nextExtras: ExtraBatchDraft[],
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
        })
      }
    },
    [normalizedCode, staffId],
  )

  const isOnline =
    typeof navigator !== 'undefined' ? navigator.onLine : true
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
      return {
        ...r,
        countedStr: entry?.countedStr ?? '',
        counted,
        diff,
        changedMeanwhile,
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
      counted: countedIds.length + extras.filter((e) => e.countedStr !== '').length,
      different: diffCount,
      notCounted: Math.max(0, totalCount - countedIds.length - extras.length),
    }
  }, [data, counts, extras])

  const handleSaveCount = () => {
    if (!clinicId || !canSaveOnline || submitting) return
    const lines: {
      product_id: string
      batch_id: string
      movement_id: string
      expected_quantity: number
      counted_quantity: number
      batch_number: string | null
      expiry_date: string | null
      is_not_known: boolean
    }[] = []

    for (const r of data ?? []) {
      const e = counts[r.batch.id]
      if (!e || e.countedStr === '') continue
      const counted = Math.trunc(Number(e.countedStr.replace(/\D+/g, '')))
      lines.push({
        product_id: r.product.id,
        batch_id: r.batch.id,
        movement_id: crypto.randomUUID(),
        expected_quantity: r.appQty,
        counted_quantity: counted,
        batch_number: r.batch.batch_number ?? null,
        expiry_date: r.batch.expiry_date ?? null,
        is_not_known: Boolean(r.batch.is_not_known),
      })
    }

    for (const ex of extras) {
      if (ex.countedStr === '') continue
      const counted = Math.trunc(Number(ex.countedStr.replace(/\D+/g, '')))
      lines.push({
        product_id: ex.productId,
        batch_id: ex.batchId,
        movement_id: crypto.randomUUID(),
        expected_quantity: 0,
        counted_quantity: counted,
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
            <Choice
              ariaLabel={t('inventory:count.title')}
              value={filter}
              onChange={(v) => setFilter(v as CountFilter)}
              options={[
                { value: 'all', label: t('inventory:count.filters.all') },
                {
                  value: 'different',
                  label: `${t('inventory:count.filters.different')} ${allEntries.different}`,
                },
                {
                  value: 'not_counted',
                  label: `${t('inventory:count.filters.notCounted')} ${allEntries.notCounted}`,
                },
              ]}
            />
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
              {
                label: t('inventory:count.different'),
                value: String(allEntries.different),
              },
              {
                label: t('inventory:count.notCountedYet'),
                value: String(allEntries.notCounted),
              },
            ]}
            actions={
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  disabled={
                    submitting || !canSaveOnline || allEntries.counted === 0
                  }
                  onClick={handleSaveCount}
                >
                  {t('inventory:count.save')}
                </Button>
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
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-ink-quiet">
                  <th className="p-2">
                    {t('inventory:count.columns.product')}
                  </th>
                  <th className="p-2 text-right">
                    {t('inventory:count.columns.appSays')}
                  </th>
                  <th className="p-2 text-right">
                    {t('inventory:count.columns.counted')}
                  </th>
                  <th className="p-2 text-right">
                    {t('inventory:count.columns.difference')}
                  </th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.batch.id}
                    className="border-b border-line align-middle"
                  >
                    <td className="p-2">
                      <div className="font-semibold text-ink">
                        {[r.product.name, r.product.strength]
                          .filter(Boolean)
                          .join(' ')}
                      </div>
                      <HelpText>
                        {r.batch.is_not_known
                          ? t('inventory:product.notKnown')
                          : [
                              r.batch.batch_number,
                              r.batch.expiry_date
                                ? formatExpiryMonthYear(r.batch.expiry_date)
                                : '',
                            ]
                              .filter(Boolean)
                              .join(', ')}
                      </HelpText>
                      {r.changedMeanwhile !== 0 ? (
                        <div className="text-xs text-warn">
                          {t('inventory:count.changedMeanwhile', {
                            diff: `${r.changedMeanwhile > 0 ? '+' : ''}${r.changedMeanwhile}`,
                          })}
                        </div>
                      ) : null}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      <div>{formatInteger(r.appQty, lang)}</div>
                      {r.packSize > 1 ? (
                        <HelpText>
                          {formatSmallestAsPacks(r.appQty, r.packSize)}
                        </HelpText>
                      ) : null}
                    </td>
                    <td className="p-2 text-right">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${r.product.name} ${r.batch.batch_number ?? ''} ${t('inventory:count.columns.counted')}`}
                        value={r.countedStr}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D+/g, '')
                          const next = { ...counts }
                          if (digits === '') delete next[r.batch.id]
                          else {
                            next[r.batch.id] = {
                              countedStr: digits,
                              expectedAtType: r.appQty,
                            }
                          }
                          setCounts(next)
                          persistDraft(location, note, next, extras)
                        }}
                        className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                      />
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {r.diff === null ? (
                        ''
                      ) : r.diff === 0 ? (
                        <span className="text-ok">0</span>
                      ) : (
                        <span className={r.diff < 0 ? 'text-bad' : 'text-warn'}>
                          {r.diff > 0 ? `+${r.diff}` : r.diff}
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setAddBatchFor({
                            productId: r.product.id,
                            productName: r.product.name,
                          })
                        }
                      >
                        {t('inventory:count.addBatch')}
                      </Button>
                    </td>
                  </tr>
                ))}
                {extras.map((ex) => {
                  const counted =
                    ex.countedStr === ''
                      ? null
                      : Math.trunc(Number(ex.countedStr))
                  return (
                    <tr
                      key={ex.batchId}
                      className="border-b border-line align-middle"
                    >
                      <td className="p-2">
                        <div className="font-semibold text-ink">
                          {ex.productName}
                        </div>
                        <HelpText>
                          {ex.batchNumber},{' '}
                          {formatExpiryMonthYear(ex.expiryDate)}
                        </HelpText>
                      </td>
                      <td className="p-2 text-right tabular-nums">0</td>
                      <td className="p-2 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`${ex.productName} ${ex.batchNumber}`}
                          value={ex.countedStr}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D+/g, '')
                            const nextEx = extras.map((x) =>
                              x.batchId === ex.batchId
                                ? { ...x, countedStr: digits }
                                : x,
                            )
                            setExtras(nextEx)
                            persistDraft(location, note, counts, nextEx)
                          }}
                          className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                        />
                      </td>
                      <td className="p-2 text-right tabular-nums text-warn">
                        {counted !== null && counted > 0 ? `+${counted}` : ''}
                      </td>
                      <td className="p-2" />
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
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
              placeholder="MM/YYYY"
              value={newBatchExp}
              onChange={setNewBatchExp}
            />
            {newBatchErr ? (
              <BodyText className="text-bad">{newBatchErr}</BodyText>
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
