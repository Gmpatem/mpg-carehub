import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WsEmptyBox,
  WsIconButton,
  WsInlineQty,
  WsPlainSelect,
  WsQuickChip,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import {
  useCatalogSearchForBill,
  useQuickAddItems,
  type CatalogBillItemOption,
} from '@/db/cashier'
import type { BillItemRecord } from '@/db/types'
import { formatMoney } from '@/lib/money'
import type { BillDraftLine } from '@/rules/billDraft'

export interface BillLinesEditorProps {
  hospitalCode: string
  clinicId: string
  currency: string
  searchLabel: string
  emptyText: string
  lines: readonly BillDraftLine[]
  /** Rows that are already on the open bill, shown first and grey. */
  savedItems?: readonly BillItemRecord[]
  onlyProducts?: boolean
  quickAddCount: number
  quickAddProducts?: boolean
  disabled?: boolean
  /** Changes when the cursor should go to the search box. */
  focusKey?: string
  onAdd: (opt: CatalogBillItemOption) => boolean
  onQuantity: (lineId: string, quantity: number) => void
  onUnit: (lineId: string, unitId: string) => void
  onRemove: (lineId: string) => void
}

/** Search, quick add and rows: the right side of New bill and Emergency. */
export function BillLinesEditor({
  hospitalCode,
  clinicId,
  currency,
  searchLabel,
  emptyText,
  lines,
  savedItems = [],
  onlyProducts = false,
  quickAddCount,
  quickAddProducts = false,
  disabled = false,
  focusKey,
  onAdd,
  onQuantity,
  onUnit,
  onRemove,
}: BillLinesEditorProps) {
  const { t, i18n } = useTranslation('cashier')
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const quickItems = useQuickAddItems(
    hospitalCode,
    clinicId,
    quickAddCount,
    quickAddProducts,
  )
  const { options, resolvedQuery } = useCatalogSearchForBill(
    hospitalCode,
    clinicId,
    query,
    {
      onlyProducts,
    },
  )
  const plain = (value: number) =>
    formatMoney(value, currency, i18n.language, false)
  const priceOrNeeded = (value: number | null) =>
    value !== null ? plain(value) : t('cashier:status.price_needed')

  useEffect(() => {
    if (focusKey && !disabled) inputRef.current?.focus()
  }, [focusKey, disabled])

  const choose = (opt: CatalogBillItemOption | undefined) => {
    if (opt && !disabled && onAdd(opt)) setQuery('')
  }

  return (
    <>
      <WsSearchInput
        ref={inputRef}
        size="large"
        active
        disabled={disabled}
        value={query}
        ariaLabel={t('cashier:bill.searchItemsLabel')}
        placeholder={searchLabel}
        clearLabel={t('cashier:ws.clearSearch')}
        onChange={setQuery}
        onClear={() => setQuery('')}
        resultsQuery={resolvedQuery}
        results={options.slice(0, 10).map((opt) => ({
          key: opt.key,
          label: opt.displayLabel,
          meta:
            opt.kind !== 'product'
              ? undefined
              : (opt.pharmacyStockSmallest ?? 0) > 0
                ? t('cashier:bill.stockCount', {
                    count: opt.pharmacyStockSmallest ?? 0,
                    unit: opt.smallestUnitName,
                  })
                : t('cashier:bill.noStock'),
          trailing: priceOrNeeded(opt.price),
        }))}
        emptyText={t('cashier:bill.noItemsMatch', { query })}
        onSelectResult={(key) => choose(options.find((o) => o.key === key))}
      />

      {quickItems.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <WsText tone="quiet">{t('cashier:ws.quickAdd')}</WsText>
          {quickItems.map((opt) => (
            <WsQuickChip
              key={opt.key}
              label={opt.displayLabel}
              disabled={disabled}
              onClick={() => onAdd(opt)}
            />
          ))}
        </div>
      ) : null}

      {lines.length === 0 && savedItems.length === 0 ? (
        <WsEmptyBox>{emptyText}</WsEmptyBox>
      ) : (
        <WsTable
          columns={[
            { key: 'item', label: t('cashier:columns.item') },
            {
              key: 'price',
              label: t('cashier:columns.unitPrice'),
              align: 'right',
              share: 'eighth',
            },
            {
              key: 'qty',
              label: t('cashier:columns.qty'),
              align: 'center',
              share: 'eighth',
            },
            {
              key: 'amount',
              label: t('cashier:columns.amount'),
              align: 'right',
              share: 'eighth',
            },
            { key: 'remove', label: '', share: 'cross' },
          ]}
        >
          {savedItems.map((item) => (
            <WsTableRow key={item.id} quiet>
              <WsTableCell first>
                <WsText tone="quiet">{item.name}</WsText>
              </WsTableCell>
              <WsTableCell align="right">
                <WsText tone="quiet" numeric>
                  {priceOrNeeded(item.unit_price)}
                </WsText>
              </WsTableCell>
              <WsTableCell align="center">
                <WsText tone="quiet" numeric>
                  {item.quantity}
                </WsText>
              </WsTableCell>
              <WsTableCell align="right">
                <WsText tone="quiet" numeric>
                  {item.amount !== null ? plain(item.amount) : '—'}
                </WsText>
              </WsTableCell>
              <WsTableCell last>{null}</WsTableCell>
            </WsTableRow>
          ))}
          {lines.map((line) => (
            <WsTableRow key={line.id} controls>
              <WsTableCell first>
                <div className="flex flex-wrap items-center gap-2">
                  <WsText weight="bold">{line.name}</WsText>
                  {line.units && line.units.length > 1 && line.unit_id ? (
                    <WsPlainSelect
                      inRow
                      ariaLabel={t('cashier:ws.unitOf', { name: line.name })}
                      value={line.unit_id}
                      options={line.units.map((u) => ({
                        value: u.id,
                        label: u.size > 1 ? `${u.name} (${u.size})` : u.name,
                      }))}
                      onChange={(unitId) => onUnit(line.id, unitId)}
                    />
                  ) : null}
                </div>
              </WsTableCell>
              <WsTableCell align="right">
                <WsText numeric>{priceOrNeeded(line.unit_price)}</WsText>
              </WsTableCell>
              <WsTableCell align="center">
                <WsInlineQty
                  value={line.quantity}
                  label={t('cashier:ws.quantityOf', { name: line.name })}
                  decreaseLabel={t('cashier:bill.decreaseQty')}
                  increaseLabel={t('cashier:bill.increaseQty')}
                  onChange={(next) => onQuantity(line.id, next)}
                />
              </WsTableCell>
              <WsTableCell align="right">
                <WsText weight="bold" numeric>
                  {line.unit_price !== null
                    ? plain(line.unit_price * line.quantity)
                    : '—'}
                </WsText>
              </WsTableCell>
              <WsTableCell last align="right">
                <WsIconButton
                  icon="x"
                  size="xs"
                  bordered={false}
                  ariaLabel={t('cashier:ws.removeRow')}
                  onClick={() => onRemove(line.id)}
                />
              </WsTableCell>
            </WsTableRow>
          ))}
        </WsTable>
      )}
    </>
  )
}
