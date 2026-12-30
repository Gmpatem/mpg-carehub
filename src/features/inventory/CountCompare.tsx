import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFoot,
  CardTable,
  CardTitle,
  CellName,
  FilterPills,
  WsCard,
} from '@/components/shared/CardParts'
import { Status } from '@/components/shared/Status'
import {
  WsEmptyState,
  WsField,
  WsPlainSelect,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { signed } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type { StockCount } from '@/features/inventory/useStockCount'
import { formatInteger } from '@/lib/format'
import {
  COUNT_DIFF_REASONS,
  type CountDiffReason,
} from '@/sync/ops/stock.count'

/** Step 2: the counts beside the system, and a reason for each difference. */
export function CountCompare({
  store,
  count,
}: {
  store: Store
  count: StockCount
}) {
  const { t } = useTranslation('inventory')
  const { lang } = store
  const { counted, summary } = count
  const [filter, setFilter] = useState<'all' | 'different'>('all')
  const shown =
    filter === 'all' ? counted : counted.filter((r) => r.counted !== r.system)

  return (
    <>
      {summary.different > 0 ? (
        <WsNoteBar tone="warn" icon="alert-triangle" plain>
          {t('count.differences', {
            count: summary.different,
            batches: t('count.batches', { count: summary.counted }),
          })}
        </WsNoteBar>
      ) : (
        <WsNoteBar tone="ok" icon="check" plain>
          {t('count.allMatch', { count: summary.counted })}
        </WsNoteBar>
      )}
      <WsCard label={t('count.results')}>
        <CardBar>
          <CardTitle
            title={`${t('count.results')} · ${t(`places.${count.location}`)}`}
          />
          <FilterPills
            ariaLabel={t('count.results')}
            value={filter}
            options={[
              { value: 'all', label: t('filters.all'), count: summary.counted },
              {
                value: 'different',
                label: t('count.differencesPill'),
                count: summary.different,
              },
            ]}
            onChange={setFilter}
          />
        </CardBar>
        {shown.length === 0 ? (
          <WsEmptyState icon="check" title={t('count.noDifference')} />
        ) : (
          <CardTable
            fields
            rows={shown}
            rowKey={(row) => row.batchId}
            columns={[
              {
                key: 'product',
                label: t('columns.product'),
                width: 28,
                render: (row) => {
                  const moved = row.system - row.entry!.expectedAtType
                  return (
                    <CellName
                      name={row.name}
                      detail={
                        moved === 0
                          ? undefined
                          : t('count.movedMeanwhile', {
                              count: signed(moved, lang),
                            })
                      }
                    />
                  )
                },
              },
              {
                key: 'batch',
                label: t('columns.batch'),
                width: 17,
                render: (row) =>
                  row.isNotKnown
                    ? t('batchNotKnown')
                    : row.batchNumber || t('noBatchNumber'),
              },
              {
                key: 'system',
                label: t('count.system'),
                width: 12,
                render: (row) => formatInteger(row.system, lang),
              },
              {
                key: 'physical',
                label: t('count.physicalShort'),
                width: 12,
                render: (row) => formatInteger(row.counted!, lang),
              },
              {
                key: 'difference',
                label: t('columns.difference'),
                width: 11,
                render: (row) => {
                  const difference = row.counted! - row.system
                  return (
                    <Status
                      tone={difference === 0 ? 'ok' : 'warn'}
                      label={signed(difference, lang)}
                    />
                  )
                },
              },
              {
                key: 'reason',
                label: t('reason'),
                full: true,
                render: (row) =>
                  row.counted === row.system ? (
                    '—'
                  ) : (
                    <WsPlainSelect
                      row
                      ariaLabel={`${row.name} ${t('reason')}`}
                      placeholder={t('choose')}
                      invalid={count.checked && !row.entry!.reason}
                      value={row.entry!.reason ?? ''}
                      options={COUNT_DIFF_REASONS.map((value) => ({
                        value,
                        label: t(`count.reasons.${value}`),
                      }))}
                      onChange={(next) =>
                        count.setReason(row.batchId, next as CountDiffReason)
                      }
                    />
                  ),
              },
            ]}
          />
        )}
        <CardFoot
          end={
            summary.different > 0 ? (
              <WsText tone="quiet">{t('count.recount')}</WsText>
            ) : null
          }
        >
          {`${t('count.matched', { count: summary.matched })} · ${t('count.discrepancies', { count: summary.different })}`}
        </CardFoot>
      </WsCard>
      <WsField
        flat
        label={t('noteOptional')}
        value={count.note}
        maxLength={240}
        onChange={count.setNote}
      />
    </>
  )
}
