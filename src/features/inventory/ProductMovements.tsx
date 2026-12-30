import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFoot,
  CardTable,
  CellName,
  WsCard,
} from '@/components/shared/CardParts'
import {
  WsEmptyState,
  WsPlainSelect,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { useProductStockDetail } from '@/db/stock'
import type { ProductRecord } from '@/db/types'
import {
  batchWords,
  productName,
  signed,
} from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { exportReportToExcel } from '@/lib/exportExcel'
import {
  formatDate,
  formatDayMonthRecent,
  formatDayMonthYear,
  formatInteger,
  formatTime,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { matchesAllWords } from '@/rules/patients'
import type { StockLocation } from '@/rules/stock'
import {
  movementLines,
  typedLater,
  type MovementLineKind,
} from '@/rules/stockDesk'

type Detail = NonNullable<ReturnType<typeof useProductStockDetail>>

const STEP = 20

/** Everything that moved, newest first, with what was left at that place. */
export function ProductMovements({
  store,
  product,
  detail,
  now,
}: {
  store: Store
  product: ProductRecord
  detail: Detail
  now: Record<StockLocation, number>
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { lang, timeZone, currency } = store
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<MovementLineKind | 'all'>('all')
  const [person, setPerson] = useState('all')
  const [limit, setLimit] = useState(STEP)

  const all = useMemo(() => {
    const lines = movementLines({
      movements: detail.movements,
      documents: detail.docById,
      now,
    })
    return lines.map((line) => {
      const m = line.movement
      const doc = m.document_id ? detail.docById.get(m.document_id) : undefined
      const batch = detail.batchById.get(m.batch_id)
      const name =
        line.kind === 'given'
          ? t('inventory:movement.givenTo', {
              place: t(
                `inventory:places.${doc?.department ?? m.department ?? 'other'}`,
              ),
            })
          : line.kind === 'removed'
            ? t('inventory:movement.removedFor', {
                reason: t(
                  `inventory:remove.reasons.${doc?.reason ?? m.reason ?? 'other'}`,
                ),
              })
            : t(`inventory:movement.${line.kind}`)
      return {
        ...line,
        name,
        detail: [
          batch ? batchWords(t, batch, lang) : '',
          doc?.supplier,
          doc?.supplier_invoice,
          doc?.taken_by,
          m.note ?? doc?.note,
          line.kind === 'delivery' &&
          typeof m.unit_cost === 'number' &&
          m.cost_unit_name
            ? t('inventory:product.costFor', {
                amount: formatMoney(m.unit_cost, currency, lang, true),
                unit: m.cost_unit_name,
              })
            : '',
          doc && typedLater(doc.doc_date, m.created_at)
            ? t('inventory:product.dated', {
                date: formatDayMonthYear(
                  `${doc.doc_date}T12:00:00Z`,
                  lang,
                  'UTC',
                ),
              })
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
        who: detail.staffNames[line.by] ?? '—',
        place: t(`inventory:places.${m.location}`),
      }
    })
  }, [detail, now, t, lang, currency])

  const kinds = [...new Set(all.map((l) => l.kind))]
  const people = new Map(all.map((l) => [l.by, l.who]))
  const found = all.filter(
    (l) =>
      (kind === 'all' || l.kind === kind) &&
      (person === 'all' || l.by === person) &&
      matchesAllWords(`${l.name} ${l.detail} ${l.who} ${l.place}`, query),
  )

  const exportExcel = () =>
    void exportReportToExcel(
      `stock-${productName(product)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}`,
      [
        {
          sheetName: t('inventory:product.movements'),
          title: productName(product),
          periodLabel: '',
          hospitalName: store.hospitalName,
          columns: [
            { header: t('inventory:product.when'), width: 18 },
            { header: t('inventory:product.movement'), width: 28 },
            { header: t('inventory:product.details'), width: 40 },
            {
              header: t('inventory:product.qty'),
              width: 10,
              format: '#,##0',
            },
            {
              header: t('inventory:product.leftAfter'),
              width: 12,
              format: '#,##0',
            },
            { header: t('inventory:product.location'), width: 12 },
            { header: t('inventory:product.by'), width: 22 },
          ],
          rows: found.map((l) => [
            `${formatDate(l.at, lang, timeZone)} ${formatTime(l.at, lang, timeZone)}`,
            l.name,
            l.detail,
            l.movement.quantity,
            l.leftAfter,
            l.place,
            l.who,
          ]),
        },
      ],
    )

  return (
    <WsCard label={t('inventory:product.movements')}>
      <CardBar>
        <WsSearchInput
          size="card"
          className="w-full md:w-card-search"
          value={query}
          ariaLabel={t('inventory:product.searchMovement')}
          placeholder={t('inventory:product.searchMovement')}
          clearLabel={t('inventory:search.clear')}
          onChange={setQuery}
          onClear={() => setQuery('')}
        />
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="w-40 min-w-0">
            <WsPlainSelect
              flat
              ariaLabel={t('inventory:product.type')}
              value={kind}
              options={[
                { value: 'all', label: t('inventory:product.allTypes') },
                ...kinds.map((k) => ({
                  value: k,
                  label: t(`inventory:movement.${k}`),
                })),
              ]}
              onChange={setKind}
            />
          </div>
          <div className="w-40 min-w-0">
            <WsPlainSelect
              flat
              ariaLabel={t('inventory:product.staff')}
              value={person}
              options={[
                { value: 'all', label: t('inventory:product.allStaff') },
                ...[...people].map(([value, label]) => ({ value, label })),
              ]}
              onChange={setPerson}
            />
          </div>
        </div>
      </CardBar>
      {found.length === 0 ? (
        <WsEmptyState
          icon="history"
          title={t(
            all.length === 0
              ? 'inventory:product.noMovements'
              : 'inventory:product.noMovementFound',
          )}
        />
      ) : (
        <>
          <CardTable
            rows={found.slice(0, limit)}
            rowKey={(line) => line.movement.id}
            columns={[
              {
                key: 'when',
                label: t('inventory:product.when'),
                width: 19,
                render: (l) =>
                  `${formatDayMonthRecent(l.at, lang, timeZone)} · ${formatTime(l.at, lang, timeZone)}`,
              },
              {
                key: 'what',
                label: t('inventory:product.movement'),
                width: 33,
                full: true,
                render: (l) => <CellName name={l.name} detail={l.detail} />,
              },
              {
                key: 'qty',
                label: t('inventory:product.qty'),
                width: 14,
                render: (l) => (
                  <span className="flex flex-col">
                    <WsText tone={l.movement.quantity > 0 ? 'ok' : 'ink'}>
                      {signed(l.movement.quantity, lang)}
                    </WsText>
                    <WsText size="label" tone="quiet">
                      {t('inventory:product.left', {
                        count: formatInteger(l.leftAfter, lang),
                      })}
                    </WsText>
                  </span>
                ),
              },
              {
                key: 'place',
                label: t('inventory:product.location'),
                width: 14,
                render: (l) => l.place,
              },
              {
                key: 'by',
                label: t('inventory:product.by'),
                render: (l) => l.who,
              },
            ]}
          />
          <CardFoot
            end={
              <>
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={exportExcel}
                >
                  {t('inventory:product.excel')}
                </Button>
                {found.length > limit ? (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => setLimit(limit + STEP)}
                  >
                    {t('inventory:product.loadMore')}
                  </Button>
                ) : null}
              </>
            }
          >
            {t(
              found.length > limit
                ? 'inventory:product.latest'
                : 'inventory:product.allShown',
            )}
          </CardFoot>
        </>
      )}
    </WsCard>
  )
}
