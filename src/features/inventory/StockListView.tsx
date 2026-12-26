import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findProductUnitByBarcodeForStock,
  useStockList,
  useStockRequests,
  type ProductStockSummaryRow,
} from '@/db/stock'
import { formatInteger } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { matchesAllWords } from '@/rules/patients'
import {
  formatBoxesAndPieces,
  formatExpiryMonthYear,
  type StockWarningCode,
} from '@/rules/stock'

type StockFilter = 'all' | 'low' | 'expiring' | 'expired' | 'out_of_stock'

interface DraftSummary {
  screen: 'stock.receive' | 'stock.send_out' | 'stock.count'
  count: number
  raw: Record<string, unknown>
}

function warningTone(code: StockWarningCode): 'ok' | 'warn' | 'bad' | 'info' {
  if (code === 'expired' || code === 'out_of_stock') return 'bad'
  if (code === 'expiring' || code === 'low') return 'warn'
  return 'info'
}

export function StockListView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{ activeStaffId?: string } | undefined>()
  const clinic = useHospitalRecord(normalizedCode)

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

  const { rows, needsFirstCountCount, loading } = useStockList(
    normalizedCode,
    clinic?.time_zone ?? null,
    clinic?.expiry_warning_days ?? 90,
  )
  const openRequests = useStockRequests(normalizedCode, { openOnly: true })

  useEffect(() => {
    if (!clinic?.id) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              appFeedback.showScan({
                kind: 'bad',
                title: t('inventory:camera.scanNotFound', {
                  code: event.code,
                }),
              })
              return
            }
            void navigate(
              hospitalPath(normalizedCode, `stock/product/${hit.product.id}`),
            )
          },
        )
      },
    })
  }, [clinic?.id, normalizedCode, navigate, t])

  const [filter, setFilter] = useState<StockFilter>('all')
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<DraftSummary[]>([])

  useEffect(() => {
    if (!staffId || !normalizedCode) return
    let cancelled = false
    const screens: DraftSummary['screen'][] = [
      'stock.receive',
      'stock.send_out',
      'stock.count',
    ]
    void Promise.all(
      screens.map((s) => readPersonDraft(normalizedCode, staffId, s)),
    ).then((results) => {
      if (cancelled) return
      const found: DraftSummary[] = []
      results.forEach((d, idx) => {
        if (!d) return
        const lines = Array.isArray(d.data.lines) ? d.data.lines.length : 0
        const counts =
          d.data.counts && typeof d.data.counts === 'object'
            ? Object.keys(d.data.counts as Record<string, unknown>).length
            : 0
        const count = screens[idx] === 'stock.count' ? counts : lines
        if (count > 0 || Boolean(d.data.supplier) || Boolean(d.data.target)) {
          found.push({ screen: screens[idx], count, raw: d.data })
        }
      })
      setDrafts(found)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, staffId])

  const counts = useMemo(() => {
    const c = {
      all: rows.length,
      low: 0,
      expiring: 0,
      expired: 0,
      out_of_stock: 0,
    }
    for (const r of rows) {
      if (r.warnings.includes('low')) c.low += 1
      if (r.warnings.includes('expiring')) c.expiring += 1
      if (r.warnings.includes('expired')) c.expired += 1
      if (r.warnings.includes('out_of_stock')) c.out_of_stock += 1
    }
    return c
  }, [rows])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter !== 'all' && !r.warnings.includes(filter)) return false
      if (q) {
        if (
          !matchesAllWords(
            `${r.product.name} ${r.product.strength ?? ''} ${r.product.form ?? ''} ${r.product.category}`,
            q,
          )
        ) {
          return false
        }
      }
      return true
    })
  }, [rows, filter, query])

  const searchResults = useMemo<SearchBoxResult[]>(() => {
    if (!query.trim()) return []
    return filtered.slice(0, 8).map((r) => ({
      id: r.id,
      name: [r.product.name, r.product.strength].filter(Boolean).join(' '),
      meta: `${r.storeQty} / ${r.pharmacyQty}`,
    }))
  }, [query, filtered])

  const columns = useMemo<readonly DataTableColumn<ProductStockSummaryRow>[]>(
    () => [
      {
        key: 'product',
        header: t('inventory:columns.product'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <BodyText weight="semibold">
              {[row.product.name, row.product.strength]
                .filter(Boolean)
                .join(' ')}
            </BodyText>
            {!row.product.active ? (
              <Status tone="info" label={t('inventory:warnings.stopped')} />
            ) : null}
          </div>
        ),
      },
      {
        key: 'store',
        header: t('inventory:columns.store'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>
            {row.packUnit && row.packUnit.size > 1
              ? formatBoxesAndPieces(row.storeQty, row.packUnit.size, {
                  box: t('inventory:units.box'),
                  boxes: t('inventory:units.boxes'),
                })
              : formatInteger(row.storeQty, lang)}
          </BodyText>
        ),
      },
      {
        key: 'pharmacy',
        header: t('inventory:columns.pharmacy'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>
            {row.packUnit && row.packUnit.size > 1
              ? formatBoxesAndPieces(row.pharmacyQty, row.packUnit.size, {
                  box: t('inventory:units.box'),
                  boxes: t('inventory:units.boxes'),
                })
              : formatInteger(row.pharmacyQty, lang)}
          </BodyText>
        ),
      },
      {
        key: 'expiry',
        header: t('inventory:columns.nearestExpiry'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {row.nearestExpiry ? formatExpiryMonthYear(row.nearestExpiry) : '—'}
          </BodyText>
        ),
      },
      {
        key: 'warning',
        header: t('inventory:columns.warning'),
        align: 'right',
        render: (row) =>
          row.worstWarning ? (
            <Status
              tone={warningTone(row.worstWarning)}
              label={t(`inventory:warnings.${row.worstWarning}`)}
            />
          ) : null,
      },
    ],
    [t, lang],
  )

  const discardDraft = (draft: DraftSummary) => {
    if (!staffId) return
    void clearPersonDraft(normalizedCode, staffId, draft.screen).then(() => {
      setDrafts((prev) => prev.filter((d) => d.screen !== draft.screen))
      appFeedback.showToast({
        message: t('inventory:discard'),
        undoLabel: t('common:actions.back'),
        onUndo: () => {
          void savePersonDraft(
            normalizedCode,
            staffId,
            draft.screen,
            draft.raw,
          ).then(() => {
            setDrafts((prev) => [...prev, draft])
          })
        },
      })
    })
  }

  return (
    <ListPage
      title={t('inventory:title')}
      subtitle={t('inventory:countProducts', { count: rows.length })}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="other"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'stock/deliveries'))
            }
          >
            {t('inventory:deliveries.button')}
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'stock/count'))
            }
          >
            {t('inventory:countStock')}
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'stock/send-out'))
            }
          >
            {t('inventory:sendOutStock')}
          </Button>
          <Button
            type="button"
            variant="main"
            onClick={() =>
              navigate(hospitalPath(normalizedCode, 'stock/receive'))
            }
          >
            {t('inventory:receiveStock')}
          </Button>
        </div>
      }
      notice={
        openRequests.length > 0 ||
        needsFirstCountCount > 0 ||
        drafts.length > 0 ? (
          <div className="flex flex-col gap-2">
            {openRequests.map((req) => (
              <Notice
                key={req.id}
                tone="info"
                title={t('inventory:requests.openNotice', {
                  name: req.askedByName,
                  lines: req.lines
                    .map((l) => `${l.name} (${l.quantity})`)
                    .join(', '),
                })}
                action={
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() =>
                      navigate(hospitalPath(normalizedCode, 'stock/send-out'), {
                        state: { requestId: req.id },
                      })
                    }
                  >
                    {t('inventory:requests.open')}
                  </Button>
                }
              />
            ))}
            {needsFirstCountCount > 0 ? (
              <Notice
                tone="info"
                title={t('inventory:firstCountsNotice', {
                  count: needsFirstCountCount,
                })}
                action={
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() =>
                      navigate(hospitalPath(normalizedCode, 'stock/prices'))
                    }
                  >
                    {t('inventory:enterCounts')}
                  </Button>
                }
              />
            ) : null}
            {drafts.map((d) => {
              const title =
                d.screen === 'stock.receive'
                  ? t('inventory:unfinishedDelivery', { count: d.count })
                  : d.screen === 'stock.send_out'
                    ? t('inventory:unfinishedSendOut', { count: d.count })
                    : t('inventory:unfinishedCount')
              const openLabel =
                d.screen === 'stock.receive'
                  ? t('inventory:openDelivery')
                  : d.screen === 'stock.send_out'
                    ? t('inventory:openSendOut')
                    : t('inventory:openCount')
              const targetPath =
                d.screen === 'stock.receive'
                  ? 'stock/receive'
                  : d.screen === 'stock.send_out'
                    ? 'stock/send-out'
                    : 'stock/count'
              return (
                <Notice
                  key={d.screen}
                  tone="warn"
                  title={title}
                  action={
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        onClick={() =>
                          navigate(hospitalPath(normalizedCode, targetPath))
                        }
                      >
                        {openLabel}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => discardDraft(d)}
                      >
                        {t('inventory:discard')}
                      </Button>
                    </div>
                  }
                />
              )
            })}
          </div>
        ) : undefined
      }
      controls={
        <div className="flex flex-col gap-3">
          <SearchBox
            label={t('inventory:searchLabel')}
            placeholder={t('inventory:searchPlaceholder')}
            value={query}
            onChange={setQuery}
            results={searchResults}
            onSelect={(res) =>
              navigate(hospitalPath(normalizedCode, `stock/product/${res.id}`))
            }
            emptyText={t('inventory:emptyTitle')}
            clearOnSelect={false}
          />
          <Choice
            ariaLabel={t('inventory:title')}
            value={filter}
            onChange={(v) => setFilter(v as StockFilter)}
            options={[
              {
                value: 'all',
                label: `${t('inventory:filters.all')} ${counts.all}`,
              },
              {
                value: 'low',
                label: `${t('inventory:filters.low')} ${counts.low}`,
              },
              {
                value: 'expiring',
                label: `${t('inventory:filters.expiring')} ${counts.expiring}`,
              },
              {
                value: 'expired',
                label: `${t('inventory:filters.expired')} ${counts.expired}`,
              },
              {
                value: 'out_of_stock',
                label: `${t('inventory:filters.out_of_stock')} ${counts.out_of_stock}`,
              },
            ]}
          />
        </div>
      }
    >
      <SectionCard>
        {loading ? (
          <LoadingRows rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={t('inventory:emptyTitle')}
            body={t('inventory:emptyBody')}
          />
        ) : (
          <DataTable
            mobileCards
            columns={columns}
            rows={filtered}
            pageSize={50}
            showMoreLabel={t('inventory:product.showMoreMovements')}
            onRowOpen={(row) =>
              navigate(hospitalPath(normalizedCode, `stock/product/${row.id}`))
            }
          />
        )}
      </SectionCard>
      {rows.length > 0 ? (
        <HelpText>{t('inventory:receive.smallestHint')}</HelpText>
      ) : null}
    </ListPage>
  )
}
