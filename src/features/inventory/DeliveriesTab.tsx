import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFoot,
  CardPager,
  CardTable,
  CellName,
  useRowsThatFit,
  WsCard,
} from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Status } from '@/components/shared/Status'
import {
  SharedIcon,
  WsEmptyState,
  WsSearchInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useStockDeliveries } from '@/db/stock'
import type { Store } from '@/features/inventory/useStore'
import { formatDayMonthYear, formatInteger, formatTime } from '@/lib/format'
import { typedLater } from '@/rules/stockDesk'

/** Deliveries that were received, newest first. */
export function DeliveriesTab({
  store,
  onOpen,
  onReceive,
}: {
  store: Store
  onOpen: (documentId: string) => void
  onReceive: () => void
}) {
  const { t } = useTranslation('inventory')
  const { lang, timeZone } = store
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const { rows, loading } = useStockDeliveries(store.hospitalCode, query)
  const { bodyRef, fit } = useRowsThatFit()
  const pages = Math.max(1, Math.ceil(rows.length / fit))
  const at = Math.min(page, pages - 1)
  const visible = rows.slice(at * fit, (at + 1) * fit)

  return (
    <WsCard label={t('tabs.deliveries')}>
      <CardBar>
        <WsSearchInput
          size="card"
          className="w-full md:w-card-search"
          value={query}
          ariaLabel={t('deliveries.search')}
          placeholder={t('deliveries.search')}
          clearLabel={t('search.clear')}
          onChange={(next) => {
            setQuery(next)
            setPage(0)
          }}
          onClear={() => setQuery('')}
        />
        <Button type="button" variant="main" onClick={onReceive}>
          <SharedIcon name="download" />
          {t('receive.title')}
        </Button>
      </CardBar>
      {loading ? (
        <LoadingRows rows={5} />
      ) : rows.length === 0 ? (
        <WsEmptyState
          icon="package"
          title={t(
            query ? 'deliveries.notFoundTitle' : 'deliveries.emptyTitle',
          )}
          body={query ? undefined : t('deliveries.emptyBody')}
        />
      ) : (
        <>
          <CardTable
            bodyRef={bodyRef}
            rows={visible}
            rowKey={(row) => row.id}
            rowLabel={(row) =>
              [row.doc.supplier, row.doc.supplier_invoice, row.doc.doc_date]
                .filter(Boolean)
                .join(' · ')
            }
            onOpen={(row) => onOpen(row.id)}
            columns={[
              {
                key: 'date',
                label: t('deliveries.date'),
                width: 15,
                render: ({ doc }) => (
                  <CellName
                    name={formatDayMonthYear(
                      `${doc.doc_date}T12:00:00Z`,
                      lang,
                      'UTC',
                    )}
                    detail={
                      typedLater(doc.doc_date, doc.created_at)
                        ? t('product.typedOn', {
                            date: formatDayMonthYear(
                              doc.created_at,
                              lang,
                              timeZone,
                            ),
                          })
                        : formatTime(doc.created_at, lang, timeZone)
                    }
                  />
                ),
              },
              {
                key: 'supplier',
                label: t('receive.supplier'),
                width: 21,
                render: ({ doc }) => doc.supplier || '—',
              },
              {
                key: 'invoice',
                label: t('deliveries.invoice'),
                width: 17,
                render: ({ doc }) => doc.supplier_invoice || '—',
              },
              {
                key: 'products',
                label: t('deliveries.products'),
                width: 11,
                render: (row) => formatInteger(row.productCount, lang),
              },
              {
                key: 'by',
                label: t('deliveries.enteredBy'),
                width: 15,
                render: (row) => row.enteredByName,
              },
              {
                key: 'status',
                label: t('columns.status'),
                width: 12,
                render: (row) =>
                  row.fixCount > 0 ? (
                    <Status tone="main" label={t('deliveries.corrected')} />
                  ) : (
                    <Status tone="ok" label={t('deliveries.recorded')} />
                  ),
              },
              {
                key: 'open',
                label: '',
                render: (row) => (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpen(row.id)
                    }}
                  >
                    {t('open')}
                  </Button>
                ),
              },
            ]}
          />
          <CardFoot
            end={
              pages > 1 ? (
                <CardPager
                  previousLabel={t('list.previous')}
                  nextLabel={t('list.next')}
                  page={at}
                  pages={pages}
                  onPage={setPage}
                />
              ) : null
            }
          >
            {t('deliveries.showing')}
          </CardFoot>
        </>
      )}
    </WsCard>
  )
}
