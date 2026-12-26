import { useTranslation } from 'react-i18next'
import { Status } from '@/components/shared/Status'
import {
  WsIconButton,
  WsInlineQty,
  WsMoreMenu,
  WsPlainSelect,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  type WsMenuOption,
} from '@/components/shared/WorkspaceParts'
import type { BillTableRow } from '@/features/cashier/cashierWorkspaceTypes'
import {
  formatDate,
  formatDateTime,
  formatTime,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'

/** What can be done with one row. What a person may not do is left out. */
export interface BillRowActions {
  onQuantity?: (rowId: string, quantity: number) => void
  onUnit?: (rowId: string, unitId: string) => void
  onRemove?: (rowId: string) => void
  onCancel?: (row: BillTableRow) => void
  onSetPrice?: (row: BillTableRow) => void
  onTakeOffReturn?: (row: BillTableRow) => void
}

export function BillRowsTable({
  rows,
  byDay,
  openedAt,
  currency,
  timeZone,
  actions,
}: {
  rows: readonly BillTableRow[]
  byDay: boolean
  /** Day of rows that carry no time of their own. */
  openedAt: string | undefined
  currency: string
  timeZone: string | null
  actions: BillRowActions
}) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const lang = i18n.language
  const plain = (value: number) => formatMoney(value, currency, lang, false)
  const dayOf = (iso: string | null | undefined) =>
    todayIsoDateInTimeZone(iso ? new Date(iso) : new Date(), timeZone)

  const columns = [
    ...(byDay ? [{ key: 'time', label: t('cashier:columns.time') }] : []),
    { key: 'item', label: t('cashier:columns.item') },
    {
      key: 'qty',
      label: t('cashier:columns.qty'),
      align: 'center' as const,
      share: 'eighth' as const,
    },
    {
      key: 'price',
      label: t('cashier:columns.unitPrice'),
      align: 'right' as const,
      share: 'sixth' as const,
    },
    {
      key: 'amount',
      label: t('cashier:columns.amount'),
      align: 'right' as const,
      share: 'quarter' as const,
    },
  ]

  const menuOf = (row: BillTableRow): WsMenuOption[] => {
    if (row.isDraft || row.cancelledAt) return []
    const { onTakeOffReturn, onSetPrice, onCancel } = actions
    const items: WsMenuOption[] = []
    if (onTakeOffReturn && row.returnedNotTakenOffUnits > 0) {
      items.push({
        label: t('cashier:returns.takeOffBill'),
        onSelect: () => onTakeOffReturn(row),
      })
    }
    if (onSetPrice && row.unitPrice === null) {
      items.push({
        label: t('cashier:bill.setPrice'),
        onSelect: () => onSetPrice(row),
      })
    }
    if (
      onCancel &&
      row.kind !== 'room' &&
      !row.takesBackItemId &&
      !row.hasReturnLine &&
      row.netDispensedSmallest === 0
    ) {
      items.push({
        label: t('cashier:bill.cancelItem'),
        onSelect: () => onCancel(row),
        danger: true,
      })
    }
    return items
  }

  const isLate = (row: BillTableRow) =>
    row.kind !== 'room' &&
    !row.takesBackItemId &&
    row.givenAt !== null &&
    dayOf(row.givenAt) < dayOf(row.createdAt)

  const renderRow = (row: BillTableRow) => {
    const { onQuantity, onUnit, onRemove } = actions
    const units = row.isDraft && onUnit ? (row.units ?? []) : []
    const at = row.givenAt ?? row.createdAt
    return (
      <WsTableRow
        key={row.id}
        cancelled={Boolean(row.cancelledAt)}
        controls={row.isDraft}
      >
        {byDay ? (
          <WsTableCell first>
            <WsText tone="quiet" numeric>
              {at ? formatTime(at, lang, timeZone) : '—'}
            </WsText>
          </WsTableCell>
        ) : null}
        <WsTableCell first={!byDay}>
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <WsText weight={row.isAccrued ? 'bold' : 'normal'}>
                {row.name}
              </WsText>
              {units.length > 1 && row.unitId ? (
                <WsPlainSelect
                  inRow
                  ariaLabel={t('cashier:ws.unitOf', { name: row.name })}
                  value={row.unitId}
                  options={units.map((u) => ({
                    value: u.id,
                    label: u.size > 1 ? `${u.name} (${u.size})` : u.name,
                  }))}
                  onChange={(unitId) => onUnit?.(row.id, unitId)}
                />
              ) : null}
              {row.isDraft ? (
                <Status tone="info" label={t('cashier:bill.unsavedBadge')} />
              ) : null}
              {row.cancelledAt ? (
                <Status tone="disabled" label={t('cashier:status.cancelled')} />
              ) : null}
              {isLate(row) ? (
                <Status tone="info" label={t('cashier:status.late')} />
              ) : null}
              {row.returnedNotTakenOffUnits > 0 ? (
                <Status
                  tone="warn"
                  label={t('cashier:returns.badge', {
                    count: row.returnedNotTakenOffUnits,
                  })}
                />
              ) : null}
              {row.isRejected ? (
                <Status tone="bad" label={t('cashier:status.not_saved')} />
              ) : row.isPending ? (
                <Status tone="warn" label={t('cashier:status.waiting')} />
              ) : null}
            </div>
            <WsMoreMenu
              ariaLabel={t('cashier:ws.rowActions')}
              bordered={false}
              revealOnRowHover
              items={menuOf(row)}
            />
          </div>
          {row.isAccrued ? (
            <WsText size="label" tone="quiet">
              {t('patients:admittedWs.accrued')}
            </WsText>
          ) : null}
          {row.takesBackItemId && row.givenAt ? (
            <WsText size="label" tone="quiet">
              {t('cashier:returns.lineDate', {
                date: formatDateTime(row.givenAt, lang, timeZone),
              })}
            </WsText>
          ) : null}
          {row.givenBatches ? (
            <WsText size="label" tone="quiet">
              {row.givenBatches}
            </WsText>
          ) : null}
        </WsTableCell>
        <WsTableCell align="center">
          {row.isDraft && onQuantity ? (
            <WsInlineQty
              value={row.quantity}
              label={t('cashier:ws.quantityOf', { name: row.name })}
              decreaseLabel={t('cashier:bill.decreaseQty')}
              increaseLabel={t('cashier:bill.increaseQty')}
              onChange={(next) => onQuantity(row.id, next)}
            />
          ) : (
            <WsText tone="quiet" numeric>
              {row.isAccrued
                ? t(
                    row.unitName === 'night'
                      ? 'cashier:bill.nights'
                      : 'cashier:bill.days',
                    { count: row.quantity },
                  )
                : row.quantity}
              {row.unitName && row.kind === 'product' && row.unitSize > 1
                ? ` ${row.unitName}`
                : ''}
            </WsText>
          )}
        </WsTableCell>
        <WsTableCell align="right">
          {row.unitPrice !== null ? (
            <WsText numeric>{plain(row.unitPrice)}</WsText>
          ) : (
            <Status tone="warn" label={t('cashier:status.price_needed')} />
          )}
        </WsTableCell>
        <WsTableCell align="right" last>
          <div className="flex items-center justify-end gap-1.5">
            <WsText weight="bold" numeric>
              {row.amount !== null ? plain(row.amount) : '—'}
            </WsText>
            {row.isDraft && onRemove ? (
              <WsIconButton
                icon="x"
                size="xs"
                bordered={false}
                ariaLabel={t('cashier:ws.removeRow')}
                onClick={() => onRemove(row.id)}
              />
            ) : null}
          </div>
        </WsTableCell>
      </WsTableRow>
    )
  }

  if (!byDay) return <WsTable columns={columns}>{rows.map(renderRow)}</WsTable>

  const days = new Map<string, BillTableRow[]>()
  for (const row of rows) {
    const day = dayOf(row.givenAt ?? row.createdAt ?? openedAt)
    days.set(day, [...(days.get(day) ?? []), row])
  }
  return (
    <div className="flex flex-col gap-3">
      {[...days.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([day, dayRows]) => (
          <div key={day} className="flex flex-col gap-1">
            <WsText size="label" weight="semibold" tone="quiet">
              {formatDate(`${day}T12:00:00Z`, lang, timeZone)}
            </WsText>
            <WsTable columns={columns}>{dayRows.map(renderRow)}</WsTable>
          </div>
        ))}
    </div>
  )
}
