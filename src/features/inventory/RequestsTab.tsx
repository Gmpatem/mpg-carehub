import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFoot,
  CardTable,
  CardTitle,
  CellName,
  WsCard,
} from '@/components/shared/CardParts'
import { Status } from '@/components/shared/Status'
import {
  SharedIcon,
  WsEmptyState,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { StockRequestViewRow } from '@/db/stock'
import { CloseRequestPopup } from '@/features/inventory/CloseRequestPopup'
import {
  countWords,
  requestNumber,
  whenWords,
} from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { formatDayMonthYear, formatTime } from '@/lib/format'

/** What the pharmacy asks for: the open list, and the chosen request under it. */
export function RequestsTab({
  store,
  requests,
  onPrepare,
}: {
  store: Store
  requests: readonly StockRequestViewRow[]
  onPrepare: (requestId: string) => void
}) {
  const { t } = useTranslation('inventory')
  const { lang, timeZone } = store
  const [openId, setOpenId] = useState('')
  const [closing, setClosing] = useState(false)
  const open = requests.find((r) => r.id === openId) ?? requests[0]

  return (
    <>
      <WsCard label={t('requests.title')}>
        <CardBar>
          <CardTitle title={t('requests.title')} />
          {requests.length > 0 ? (
            <Status
              tone="main"
              label={t('requests.awaiting', { count: requests.length })}
            />
          ) : null}
        </CardBar>
        {requests.length === 0 ? (
          <WsEmptyState
            icon="check"
            title={t('requests.emptyTitle')}
            body={t('requests.emptyBody')}
          />
        ) : (
          <CardTable
            rows={requests}
            rowKey={(row) => row.id}
            columns={[
              {
                key: 'request',
                label: t('requests.request'),
                width: 17,
                render: (row) => <CellName name={requestNumber(row.id)} />,
              },
              {
                key: 'by',
                label: t('requests.by'),
                width: 24,
                render: (row) => (
                  <span className="flex flex-col">
                    <span>{row.askedByName}</span>
                    <WsText size="label" tone="quiet">
                      {t('places.pharmacy')}
                    </WsText>
                  </span>
                ),
              },
              {
                key: 'items',
                label: t('requests.items'),
                width: 15,
                render: (row) => t('products', { count: row.lines.length }),
              },
              {
                key: 'received',
                label: t('requests.received'),
                width: 19,
                render: (row) =>
                  whenWords(t, row.request.asked_at, lang, timeZone),
              },
              {
                key: 'status',
                label: t('columns.status'),
                width: 15,
                render: () => (
                  <Status tone="warn" label={t('requests.awaitingStock')} />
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
                    aria-label={`${t('open')} ${requestNumber(row.id)}`}
                    aria-pressed={row.id === open?.id}
                    onClick={() => setOpenId(row.id)}
                  >
                    {t('open')}
                  </Button>
                ),
              },
            ]}
          />
        )}
      </WsCard>

      {open ? (
        <WsCard label={requestNumber(open.id)}>
          <CardBar>
            <CardTitle
              title={`${requestNumber(open.id)} · ${open.askedByName}`}
              body={`${t('places.pharmacy')} · ${formatDayMonthYear(open.request.asked_at, lang, timeZone)}, ${formatTime(open.request.asked_at, lang, timeZone)}`}
            />
            <div className="flex flex-wrap items-center gap-2.5">
              {store.may('stock.close_request') ? (
                <Button
                  type="button"
                  variant="remove"
                  onClick={() => setClosing(true)}
                >
                  {t('requests.close')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="main"
                onClick={() => onPrepare(open.id)}
              >
                <SharedIcon name="upload" />
                {t('requests.prepare')}
              </Button>
            </div>
          </CardBar>
          <CardTable
            rows={open.lines}
            rowKey={(line) => line.product_id}
            columns={[
              {
                key: 'product',
                label: t('requests.product'),
                width: 43,
                render: (line) => <CellName name={line.name} />,
              },
              {
                key: 'requested',
                label: t('columns.requested'),
                width: 19,
                render: (line) =>
                  countWords(line.quantity, line.unitName, lang),
              },
              {
                key: 'available',
                label: t('requests.available'),
                width: 22,
                render: (line) =>
                  countWords(line.storeQty, line.unitName, lang),
              },
              {
                key: 'state',
                label: '',
                render: (line) =>
                  line.storeQty >= line.quantity ? (
                    <Status tone="ok" label={t('requests.isAvailable')} />
                  ) : line.storeQty > 0 ? (
                    <Status tone="warn" label={t('requests.isShort')} />
                  ) : (
                    <Status tone="bad" label={t('status.out_of_stock')} />
                  ),
              },
            ]}
          />
          {open.request.note ? (
            <CardFoot>
              {t('requests.note', { note: open.request.note })}
            </CardFoot>
          ) : null}
        </WsCard>
      ) : null}

      {closing && open ? (
        <CloseRequestPopup
          store={store}
          request={open}
          onClose={() => setClosing(false)}
        />
      ) : null}
    </>
  )
}
