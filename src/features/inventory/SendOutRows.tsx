import { useTranslation } from 'react-i18next'
import {
  CardTable,
  CellName,
  type CardTableColumn,
} from '@/components/shared/CardParts'
import {
  WsIconButton,
  WsPlainSelect,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { unitWords } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type { SendOut, SendRow } from '@/features/inventory/useSendOut'
import { formatExpiryInWords, formatInteger } from '@/lib/format'

/** Batches that leave first. Shown so the right box is taken off the shelf. */
function Allocation({
  store,
  row,
  counts,
}: {
  store: Store
  row: SendRow
  counts: boolean
}) {
  const { t } = useTranslation('inventory')
  const { lang } = store
  const { stock } = row
  if (!stock || row.quantity <= 0) return '—'
  return (
    <span className="flex flex-col gap-1">
      {stock.noneInDate ? (
        <WsText tone="bad" weight="semibold">
          {t('sendOut.noneInDate')}
        </WsText>
      ) : (
        stock.allocations.map((a) => (
          <span key={a.batch_id} className="flex min-w-0 flex-col">
            <span className="truncate">
              {a.is_not_known
                ? t('batchNotKnown')
                : a.batch_number || t('noBatchNumber')}
            </span>
            <WsText size="label" tone="quiet">
              {[
                a.expiry_date ? formatExpiryInWords(a.expiry_date, lang) : '',
                counts || stock.allocations.length > 1
                  ? formatInteger(a.quantity, lang)
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </WsText>
          </span>
        ))
      )}
      {stock.shortfall > 0 && !stock.noneInDate ? (
        <WsText size="label" weight="semibold" tone="warn">
          {t('sendOut.short', {
            count: stock.availableInDate,
          })}
        </WsText>
      ) : null}
    </span>
  )
}

export function SendOutRows({
  store,
  sendOut,
  rows,
}: {
  store: Store
  sendOut: SendOut
  rows: readonly SendRow[]
}) {
  const { t } = useTranslation('inventory')
  const { lang } = store
  const { target } = sendOut.draft
  const asked = sendOut.rows.some((r) => r.requested !== undefined)
  const quantityLabel =
    target === 'to_store'
      ? t('sendOut.returnQty')
      : target === 'pharmacy'
        ? t('sendOut.sendNow')
        : t('columns.quantity')

  const columns: CardTableColumn<SendRow>[] = [
    {
      key: 'product',
      label: t('columns.product'),
      width: asked ? 25 : 31,
      render: (row) => <CellName name={row.name} />,
    },
    ...(asked
      ? [
          {
            key: 'requested',
            label: t('columns.requested'),
            width: 11,
            render: (row: SendRow) =>
              row.requested === undefined
                ? '—'
                : formatInteger(row.requested, lang),
          },
        ]
      : []),
    {
      key: 'available',
      label:
        target === 'to_store'
          ? t('sendOut.inPharmacy')
          : target === 'pharmacy'
            ? t('sendOut.inStore')
            : t('sendOut.available'),
      width: asked ? 10 : 12,
      render: (row) => formatInteger(row.available, lang),
    },
    {
      key: 'quantity',
      label: quantityLabel,
      width: 12,
      render: (row) => (
        <WsTextInput
          row
          digitsOnly
          grouped
          maxLength={7}
          ariaLabel={`${row.name} ${quantityLabel}`}
          inputRef={(el) => {
            if (!el || sendOut.focusRef.current !== row.lineId) return
            sendOut.focusRef.current = null
            el.focus()
            el.select()
          }}
          value={row.qtyStr}
          invalid={sendOut.checked && row.quantity <= 0}
          onChange={(qtyStr) => sendOut.update(row.lineId, { qtyStr })}
        />
      ),
    },
    {
      key: 'unit',
      label: t('columns.unit'),
      width: 15,
      render: (row) => (
        <WsPlainSelect
          row
          ariaLabel={`${row.name} ${t('columns.unit')}`}
          value={row.unitId}
          options={row.units.map((u) => ({
            value: u.id,
            label: unitWords(t, u),
          }))}
          onChange={(unitId) => sendOut.update(row.lineId, { unitId })}
        />
      ),
    },
    {
      key: 'batch',
      label: t('sendOut.allocation'),
      full: true,
      render: (row) => (
        <Allocation store={store} row={row} counts={target === 'pharmacy'} />
      ),
    },
    {
      key: 'remove',
      label: '',
      width: 6,
      align: 'center',
      render: (row) => (
        <WsIconButton
          icon="x"
          bordered={false}
          ariaLabel={t('removeRow', { name: row.name })}
          onClick={() => sendOut.remove(row.lineId)}
        />
      ),
    },
  ]

  return (
    <CardTable
      fields
      rows={rows}
      rowKey={(row) => row.lineId}
      columns={columns}
    />
  )
}
