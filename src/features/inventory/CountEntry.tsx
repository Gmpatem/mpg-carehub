import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardFoot,
  CardTable,
  CellName,
  WsCard,
} from '@/components/shared/CardParts'
import {
  ActionLink,
  SharedIcon,
  WsEmptyState,
  WsFieldBox,
  WsPlainSelect,
  WsQuickChip,
  WsSearchInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { useCountThisWeek } from '@/db/stock'
import { AddBatchPopup } from '@/features/inventory/AddBatchPopup'
import {
  CameraArea,
  CameraButton,
  type Camera,
} from '@/features/inventory/CameraArea'
import { capital, digitsOf, unitWords } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type { CountRow, StockCount } from '@/features/inventory/useStockCount'
import { formatExpiryInWords } from '@/lib/format'
import { unitForCount } from '@/rules/dispense'
import { matchesAllWords } from '@/rules/patients'
import { packsToSmallest, type StockLocation } from '@/rules/stock'
import { splitIntoPacks } from '@/rules/stockDesk'

const STEP = 50

/** Packs and single pieces in two fields, or everything in one. */
function CountField({
  store,
  row,
  inPacks,
  inputRef,
  onChange,
}: {
  store: Store
  row: CountRow
  inPacks: boolean
  inputRef: (el: HTMLInputElement | null) => void
  onChange: (countedStr: string) => void
}) {
  const { t } = useTranslation('inventory')
  const label = [row.name, row.batchNumber, t('count.physical')]
    .filter(Boolean)
    .join(' ')
  if (!inPacks) {
    return (
      <WsTextInput
        row
        digitsOnly
        grouped
        maxLength={8}
        ariaLabel={label}
        inputRef={inputRef}
        value={row.entry?.countedStr ?? ''}
        onChange={onChange}
      />
    )
  }
  const { packs, pieces } = splitIntoPacks(row.counted ?? 0, row.packSize)
  const text = (value: number) => (row.counted === null ? '' : String(value))
  const total = (nextPacks: number, nextPieces: number) =>
    String(packsToSmallest(nextPacks, row.packSize) + nextPieces)
  return (
    <span className="flex items-center gap-1.5">
      <WsTextInput
        row
        digitsOnly
        maxLength={6}
        ariaLabel={`${label} ${row.packName}`}
        inputRef={inputRef}
        value={text(packs)}
        onChange={(next) =>
          onChange(!next && !pieces ? '' : total(digitsOf(next), pieces))
        }
      />
      <WsText tone="quiet">+</WsText>
      <WsTextInput
        row
        digitsOnly
        maxLength={6}
        ariaLabel={`${label} ${unitForCount(row.unitName, 2, store.lang)}`}
        value={text(pieces)}
        onChange={(next) =>
          onChange(!next && !packs ? '' : total(packs, digitsOf(next)))
        }
      />
    </span>
  )
}

/** Step 1: what somebody counts, without the figures of the system. */
export function CountEntry({
  store,
  count,
  camera,
  query,
  onQuery,
  focusRef,
}: {
  store: Store
  count: StockCount
  camera: Camera
  query: string
  onQuery: (query: string) => void
  focusRef: RefObject<string | null>
}) {
  const { t } = useTranslation('inventory')
  const { lang } = store
  const { rows, counted, location } = count
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [limit, setLimit] = useState(STEP)
  const [adding, setAdding] = useState(false)
  const [inPacks, setInPacks] = useState<ReadonlySet<string>>(new Set())
  const thisWeek = useCountThisWeek(
    store.hospitalCode,
    store.clinicId,
    location,
  )
  const open = rows.length - counted.length
  const found = rows.filter(
    (r) =>
      (!onlyOpen || r.counted === null) &&
      matchesAllWords(`${r.name} ${r.batchNumber ?? ''}`, query),
  )

  const table = (shown: readonly CountRow[]) => (
    <CardTable
      fields
      rows={shown}
      rowKey={(row) => row.batchId}
      columns={[
        {
          key: 'product',
          label: t('columns.product'),
          width: 32,
          render: (row) => <CellName name={row.name} />,
        },
        {
          key: 'batch',
          label: t('columns.batch'),
          width: 19,
          render: (row) =>
            row.isNotKnown
              ? t('batchNotKnown')
              : row.batchNumber || t('noBatchNumber'),
        },
        {
          key: 'expiry',
          label: t('columns.expiry'),
          width: 17,
          render: (row) =>
            row.expiryDate ? formatExpiryInWords(row.expiryDate, lang) : '—',
        },
        {
          key: 'count',
          label: t('count.physical'),
          width: 19,
          render: (row) => (
            <CountField
              store={store}
              row={row}
              inPacks={row.packSize > 1 && inPacks.has(row.productId)}
              inputRef={(el) => {
                if (!el || focusRef.current !== row.batchId) return
                focusRef.current = null
                el.focus()
                el.select()
              }}
              onChange={(countedStr) => count.setCount(row, countedStr)}
            />
          ),
        },
        {
          key: 'unit',
          label: t('columns.unit'),
          render: (row) =>
            row.packSize > 1 ? (
              <WsPlainSelect<'piece' | 'pack'>
                row
                ariaLabel={`${row.name} ${t('columns.unit')}`}
                value={inPacks.has(row.productId) ? 'pack' : 'piece'}
                options={[
                  { value: 'piece', label: capital(row.unitName) },
                  {
                    value: 'pack',
                    label: unitWords(t, {
                      name: row.packName,
                      size: row.packSize,
                    }),
                  },
                ]}
                onChange={(next) =>
                  setInPacks((now) => {
                    const after = new Set(now)
                    if (next === 'pack') after.add(row.productId)
                    else after.delete(row.productId)
                    return after
                  })
                }
              />
            ) : (
              capital(row.unitName)
            ),
        },
      ]}
    />
  )

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <WsFieldBox
          flat
          label={t('product.location')}
          className="w-full sm:w-field"
        >
          <WsPlainSelect<StockLocation>
            flat
            ariaLabel={t('product.location')}
            value={location}
            options={[
              { value: 'store', label: t('places.store') },
              { value: 'pharmacy', label: t('places.pharmacy') },
            ]}
            onChange={count.setLocation}
          />
        </WsFieldBox>
        <div className="flex w-full flex-wrap items-end gap-2.5 md:w-auto">
          <WsFieldBox
            flat
            label={t('count.filter')}
            className="w-full md:w-half-field"
          >
            <WsSearchInput
              size="card"
              value={query}
              ariaLabel={t('count.filter')}
              placeholder={t('search.placeholder')}
              clearLabel={t('search.clear')}
              onChange={(next) => {
                onQuery(next)
                setLimit(STEP)
              }}
              onClear={() => onQuery('')}
            />
          </WsFieldBox>
          <CameraButton camera={camera} />
          <Button type="button" variant="other" onClick={() => setAdding(true)}>
            <SharedIcon name="plus" />
            {t('count.addBatch')}
          </Button>
        </div>
      </div>
      <WsNoteBar tone="main" icon="package" plain>
        {t('count.blind')}
      </WsNoteBar>
      {thisWeek && thisWeek.length > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <WsText tone="quiet" className="mr-1">
            {t('count.thisWeek')}
          </WsText>
          {thisWeek.map((item) => (
            <WsQuickChip
              key={item.id}
              label={item.name}
              onClick={() => onQuery(item.name)}
            />
          ))}
        </div>
      ) : null}
      <CameraArea camera={camera}>
        {(productId) => table(rows.filter((r) => r.productId === productId))}
      </CameraArea>
      {camera.sight && 'rowId' in camera.sight ? null : (
        <WsCard label={t('count.stepCount')}>
          {found.length === 0 ? (
            <WsEmptyState
              icon="package"
              title={t(
                rows.length === 0 ? 'count.noneTitle' : 'list.emptyTitle',
              )}
              body={t(rows.length === 0 ? 'count.noneBody' : 'list.emptyBody')}
            />
          ) : (
            table(found.slice(0, limit))
          )}
          <CardFoot
            end={
              <>
                {found.length > limit ? (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => setLimit(limit + STEP)}
                  >
                    {t('list.more')}
                  </Button>
                ) : null}
                <WsText size="item" tone="quiet">
                  {t('drafts.savedHere')}
                </WsText>
              </>
            }
          >
            <span>{t('count.entered', { count: counted.length })}</span>
            {open > 0 || onlyOpen ? (
              <ActionLink onClick={() => setOnlyOpen(!onlyOpen)}>
                {onlyOpen
                  ? t('count.showAll')
                  : t('count.showOpen', { count: open })}
              </ActionLink>
            ) : null}
          </CardFoot>
        </WsCard>
      )}
      {adding ? (
        <AddBatchPopup
          store={store}
          product={found.length > 0 && query ? found[0] : undefined}
          onAdd={(batch, countedStr) => {
            count.addBatch(batch, countedStr)
            onQuery(batch.productName)
            setAdding(false)
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  )
}
