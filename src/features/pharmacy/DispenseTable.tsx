import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Status } from '@/components/shared/Status'
import {
  ActionLink,
  WsDividerList,
  WsInlineQty,
  WsPlainSelect,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { BatchStockCandidate } from '@/rules/stock'
import { packLabel } from '@/features/pharmacy/drugDrafts'
import type { Dispense, DispenseRow } from '@/features/pharmacy/useDispense'
import { formatExpiryMonthYear } from '@/rules/stock'
import { countWithUnit } from '@/rules/dispense'
import { formatExpiryInWords } from '@/lib/format'
import { usePanelLayout } from '@/lib/usePanelLayout'

/** Rows stay close together from here on: the unit under the box is left out. */
const MANY_ROWS = 5

/** What still has to be handed over, with its batch and how many were scanned. */
export function DispenseTable({
  dispense,
  canRemove,
  onRemove,
}: {
  dispense: Dispense
  canRemove: boolean
  onRemove: (row: DispenseRow) => void
}) {
  const { t, i18n } = useTranslation(['pharmacy'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const layout = usePanelLayout()
  const { rows, detail, todayIso } = dispense
  const roomy = rows.length < MANY_ROWS

  const batchOf = (row: DispenseRow) => (
    <BatchChoice
      row={row}
      batches={detail?.batchesByProduct.get(row.productId) ?? []}
      todayIso={todayIso}
      onChange={(batchId) => dispense.setBatch(row, batchId)}
    />
  )
  const expiryOf = (row: DispenseRow) =>
    formatExpiryInWords(row.stock.allocations[0]?.expiry_date, lang)
  const leftOf = (row: DispenseRow) =>
    row.source === 'draft' ? '—' : countWithUnit(row.left, row, lang)
  const nameOf = (row: DispenseRow) => (
    <DrugName
      row={row}
      onUnit={(unitId) => dispense.setUnit(row, unitId)}
      onRemove={
        row.source === 'draft' || (canRemove && row.untouched)
          ? () => onRemove(row)
          : undefined
      }
    />
  )
  const quantityOf = (row: DispenseRow, withUnit: boolean) => (
    <div className="inline-flex flex-col items-center gap-0.5">
      <WsInlineQty
        wide
        value={row.quantity}
        min={row.source === 'draft' ? 1 : 0}
        max={row.maxQuantity}
        label={t('pharmacy:dispense.lineOf', {
          name: row.name,
          what: t('pharmacy:dispense.columns.giveNow'),
        })}
        decreaseLabel={t('pharmacy:dispense.fewer', { name: row.name })}
        increaseLabel={t('pharmacy:dispense.more', { name: row.name })}
        onChange={(quantity) => dispense.setQuantity(row, quantity)}
      />
      {withUnit ? <WsText tone="quiet">{row.quantityUnit}</WsText> : null}
    </div>
  )
  const checkedOf = (row: DispenseRow) => <CheckedLabel row={row} />

  if (layout === 'phone') {
    return (
      <WsDividerList>
        {rows.map((row) => (
          <div key={row.id} className="flex flex-col gap-3 py-4">
            <div className="flex items-start justify-between gap-3">
              {nameOf(row)}
              <div className="w-26 shrink-0">{checkedOf(row)}</div>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex w-40 flex-col gap-1">
                {batchOf(row)}
                <WsText tone="quiet">{expiryOf(row)}</WsText>
              </div>
              <div className="flex flex-col items-end gap-1">
                {quantityOf(row, true)}
              </div>
            </div>
            <WsText tone="quiet">
              {t('pharmacy:dispense.lineOf', {
                name: t('pharmacy:dispense.columns.leftToGive'),
                what: leftOf(row),
              })}
            </WsText>
          </div>
        ))}
      </WsDividerList>
    )
  }

  const wide = layout === 'desktop'
  return (
    <WsTable
      columns={[
        { key: 'drug', label: t('pharmacy:dispense.columns.drug') },
        {
          key: 'left',
          label: t('pharmacy:dispense.columns.leftToGive'),
          align: 'right',
          share: wide ? 'eighth' : undefined,
        },
        {
          key: 'batch',
          label: t('pharmacy:dispense.columns.batch'),
          inset: false,
          share: wide ? 'fifth' : undefined,
        },
        ...(wide
          ? [
              {
                key: 'expiry',
                label: t('pharmacy:dispense.columns.expiry'),
                share: 'eighth' as const,
              },
            ]
          : []),
        {
          key: 'giveNow',
          label: t('pharmacy:dispense.columns.giveNow'),
          align: 'center',
          share: wide ? 'sixth' : undefined,
        },
        {
          key: 'checked',
          label: t('pharmacy:dispense.columns.checked'),
          align: 'right',
          share: wide ? 'sixth' : undefined,
        },
      ]}
    >
      {rows.map((row) => (
        <WsTableRow key={row.id} work fresh={row.isNew}>
          <WsTableCell first>{nameOf(row)}</WsTableCell>
          <WsTableCell align="right">
            <WsText size="item" numeric className="whitespace-nowrap">
              {leftOf(row)}
            </WsText>
          </WsTableCell>
          <WsTableCell control className="pl-5">
            <div className="flex w-40 max-w-full min-w-28 flex-col gap-1">
              {batchOf(row)}
              {wide ? null : (
                <WsText size="label" tone="quiet">
                  {expiryOf(row)}
                </WsText>
              )}
            </div>
          </WsTableCell>
          {wide ? (
            <WsTableCell>
              <WsText size="item" tone="quiet" className="whitespace-nowrap">
                {expiryOf(row)}
              </WsText>
            </WsTableCell>
          ) : null}
          <WsTableCell control align="center">
            {quantityOf(row, roomy)}
          </WsTableCell>
          <WsTableCell control last>
            <div className="ml-auto w-26">{checkedOf(row)}</div>
          </WsTableCell>
        </WsTableRow>
      ))}
    </WsTable>
  )
}

function DrugName({
  row,
  onUnit,
  onRemove,
}: {
  row: DispenseRow
  onUnit: (unitId: string) => void
  onRemove?: () => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const remarks = [
    row.unitPrice === null ? t('pharmacy:newList.priceNeeded') : '',
    row.stock.noneInDate ? t('pharmacy:dispense.noneInDate') : '',
    row.stock.skippedExpired ? t('pharmacy:dispense.expiredLeftOut') : '',
    row.stock.expiresSoon ? t('pharmacy:dispense.expiresSoon') : '',
  ].filter(Boolean)
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <WsText size="item" weight="bold">
        {row.name}
      </WsText>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <WsText tone={row.isNew ? 'main' : 'quiet'}>
          {row.isNew
            ? row.draft && row.units.length > 1
              ? t('pharmacy:dispense.newWord')
              : t('pharmacy:dispense.newUnit', { unit: row.unitName })
            : row.unitName}
        </WsText>
        {row.draft && row.units.length > 1 ? (
          <WsPlainSelect
            inRow
            ariaLabel={t('pharmacy:addDrugs.unitOf', { name: row.name })}
            value={
              row.draft.unitId ??
              row.units.find((u) => u.name === row.unitName)?.id ??
              row.units[0]!.id
            }
            options={row.units.map((u) => ({
              value: u.id,
              label: packLabel(u),
            }))}
            onChange={onUnit}
          />
        ) : null}
        {onRemove ? (
          <ActionLink size="label" tone="quiet" onClick={onRemove}>
            {t('pharmacy:newList.cancelItem')}
          </ActionLink>
        ) : null}
      </div>
      {remarks.map((text) => (
        <WsText key={text} size="label" weight="semibold" tone="warn">
          {text}
        </WsText>
      ))}
    </div>
  )
}

function BatchChoice({
  row,
  batches,
  todayIso,
  onChange,
}: {
  row: DispenseRow
  batches: readonly BatchStockCandidate[]
  todayIso: string
  onChange: (batchId: string) => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const { allocations } = row.stock
  const numberOf = (b: {
    batch_number: string | null
    is_not_known: boolean
  }) => (!b.is_not_known && b.batch_number) || t('pharmacy:dispense.notKnown')
  const first = allocations[0]
  const choices = batches.filter(
    (b) =>
      !b.is_not_known && (b.quantity > 0 || b.batch_id === first?.batch_id),
  )
  if (!first || !choices.some((b) => b.batch_id === first.batch_id)) {
    return <WsText tone="quiet">{first ? numberOf(first) : '—'}</WsText>
  }
  const isExpired = (b: BatchStockCandidate) =>
    Boolean(b.expiry_date && b.expiry_date < todayIso)
  return (
    <>
      <WsPlainSelect
        boxed
        compact
        ariaLabel={t('pharmacy:dispense.lineOf', {
          name: row.name,
          what: t('pharmacy:dispense.columns.batch'),
        })}
        value={first.batch_id}
        shown={numberOf(first)}
        options={choices.map((b) => ({
          value: b.batch_id,
          disabled: isExpired(b),
          label: [
            numberOf(b),
            formatExpiryMonthYear(b.expiry_date),
            t('pharmacy:dispense.leftPieces', { count: b.quantity }),
            isExpired(b) ? t('pharmacy:dispense.expiredTag') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }))}
        onChange={onChange}
      />
      {allocations.length > 1 ? (
        <WsText size="label" tone="quiet">
          {allocations.map((a) => `${numberOf(a)} (${a.quantity})`).join(', ')}
        </WsText>
      ) : null}
    </>
  )
}

function CheckedLabel({ row }: { row: DispenseRow }) {
  const { t } = useTranslation(['pharmacy'])
  const status: React.ComponentProps<typeof Status> =
    row.checked <= 0
      ? { tone: 'neutral', label: t('pharmacy:dispense.notScanned') }
      : row.checked >= row.giveNow
        ? { tone: 'ok', label: t('pharmacy:dispense.complete') }
        : {
            tone: 'info',
            label: t('pharmacy:dispense.checkedOf', {
              done: row.checked,
              total: row.giveNow,
            }),
          }
  return <Status {...status} wide />
}
