import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFoot,
  CardPager,
  CardTable,
  CellName,
  FilterPills,
  useRowsThatFit,
  WsCard,
} from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { Status, type StatusTone } from '@/components/shared/Status'
import {
  RowArrow,
  WsEmptyState,
  WsSearchInput,
} from '@/components/shared/WorkspaceParts'
import { useStockList } from '@/db/stock'
import { productDetail } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { useStockScan } from '@/features/inventory/useStockScan'
import { formatExpiryInWords, formatInteger } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { matchesAllWords } from '@/rules/patients'
import { storeStates, storeStatus, type StoreStatus } from '@/rules/stockDesk'

const FILTERS = ['all', 'low', 'expiring', 'expired', 'out_of_stock'] as const
type Filter = (typeof FILTERS)[number]

const TONE: Record<StoreStatus, StatusTone> = {
  in_stock: 'ok',
  low: 'warn',
  expiring: 'warn',
  expired: 'bad',
  out_of_stock: 'bad',
  stopped: 'neutral',
}

/** Every product with what lies in the store and in the pharmacy. */
export function StockTab({
  store,
  onOpen,
}: {
  store: Store
  onOpen: (productId: string) => void
}) {
  const { t } = useTranslation('inventory')
  const { lang } = store
  const { rows, loading } = useStockList(
    store.hospitalCode,
    store.timeZone,
    store.expiryWarningDays,
  )
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(0)
  const { bodyRef, fit } = useRowsThatFit()

  const onScan = useStockScan({
    store,
    onFound: (hit) => onOpen(hit.product.id),
  })
  const scanRef = useRef(onScan)
  useEffect(() => {
    scanRef.current = onScan
  })
  useEffect(
    () =>
      registerScannerClaim({
        onScan: (event) => {
          if (!isPopupOpen()) scanRef.current(event)
        },
      }),
    [],
  )

  const all = useMemo(
    () => rows.map((row) => ({ ...row, states: storeStates(row) })),
    [rows],
  )
  const found = useMemo(() => {
    const typed = query.trim()
    if (!typed) return all
    return all.filter(({ product: p }) =>
      matchesAllWords(
        `${p.name} ${p.strength ?? ''} ${p.form ?? ''} ${p.category}`,
        typed,
      ),
    )
  }, [all, query])
  const shown =
    filter === 'all' ? found : found.filter((r) => r.states.includes(filter))
  const pages = Math.max(1, Math.ceil(shown.length / fit))
  const at = Math.min(page, pages - 1)
  const visible = shown.slice(at * fit, (at + 1) * fit)

  if (loading) return <LoadingRows rows={9} />

  return (
    <WsCard label={t('title')}>
      <CardBar>
        <WsSearchInput
          size="card"
          className="w-full md:w-card-search"
          value={query}
          ariaLabel={t('search.stock')}
          placeholder={t('search.stock')}
          clearLabel={t('search.clear')}
          onChange={(next) => {
            setQuery(next)
            setPage(0)
          }}
          onClear={() => setQuery('')}
          onEnter={() => {
            if (visible[0]) onOpen(visible[0].id)
          }}
        />
        <FilterPills
          ariaLabel={t('columns.status')}
          value={filter}
          onChange={(next) => {
            setFilter(next)
            setPage(0)
          }}
          options={FILTERS.map((value) => ({
            value,
            label: t(`filters.${value}`),
            count:
              value === 'all'
                ? found.length
                : found.filter((r) => r.states.includes(value)).length,
          }))}
        />
      </CardBar>
      {shown.length === 0 ? (
        <WsEmptyState
          icon="package"
          title={t(all.length === 0 ? 'list.noneTitle' : 'list.emptyTitle')}
          body={t(all.length === 0 ? 'list.noneBody' : 'list.emptyBody')}
        />
      ) : (
        <>
          <CardTable
            bodyRef={bodyRef}
            rows={visible}
            rowKey={(row) => row.id}
            rowLabel={(row) =>
              [row.product.name, row.product.strength].filter(Boolean).join(' ')
            }
            onOpen={(row) => onOpen(row.id)}
            minRows={at > 0 ? fit : undefined}
            columns={[
              {
                key: 'product',
                label: t('columns.product'),
                width: 33,
                render: (row) => (
                  <CellName
                    name={row.product.name}
                    detail={productDetail(row.product)}
                  />
                ),
              },
              {
                key: 'store',
                label: t('columns.store'),
                width: 13,
                render: (row) => (
                  <CellName name={formatInteger(row.storeQty, lang)} />
                ),
              },
              {
                key: 'pharmacy',
                label: t('columns.pharmacy'),
                width: 14,
                render: (row) => formatInteger(row.pharmacyQty, lang),
              },
              {
                key: 'expiry',
                label: t('columns.nearestExpiry'),
                width: 16,
                render: (row) =>
                  row.nearestExpiry
                    ? formatExpiryInWords(row.nearestExpiry, lang)
                    : '—',
              },
              {
                key: 'status',
                label: t('columns.status'),
                width: 18,
                render: (row) => {
                  const status = storeStatus(row.states)
                  return (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Status
                        tone={TONE[status]}
                        label={t(`status.${status}`)}
                      />
                      {!row.product.active && status !== 'stopped' ? (
                        <Status tone="neutral" label={t('status.stopped')} />
                      ) : null}
                    </span>
                  )
                },
              },
              {
                key: 'open',
                label: '',
                align: 'center',
                wideOnly: true,
                render: () => <RowArrow />,
              },
            ]}
          />
          <CardFoot
            end={
              <CardPager
                previousLabel={t('list.previous')}
                nextLabel={t('list.next')}
                page={at}
                pages={pages}
                onPage={setPage}
              />
            }
          >
            {t('list.showing', {
              shown: visible.length,
              count: shown.length,
            })}
          </CardFoot>
        </>
      )}
    </WsCard>
  )
}
