import { useTranslation } from 'react-i18next'
import {
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { BillItemRecord } from '@/db/types'
import { formatMoney } from '@/lib/money'
import type { RoomChargeResult } from '@/rules/admission'

/** Bill of an admitted patient: saved lines, then the room counted so far. */
export function AdmissionBillTable({
  items,
  room,
  roomNote,
  perDay,
  currency,
}: {
  items: readonly BillItemRecord[]
  /** Room charges that are not on the bill yet. */
  room: RoomChargeResult | null
  /** Small line under the room, for example that it still counts. */
  roomNote?: string
  perDay: boolean
  currency: string
}) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const plain = (amount: number | null) =>
    amount === null ? '—' : formatMoney(amount, currency, i18n.language, false)
  const units = (count: number, day: boolean) =>
    t(day ? 'cashier:bill.days' : 'cashier:bill.nights', { count })

  const row = (line: {
    id: string
    name: string
    note?: string
    strong?: boolean
    qty: string
    price: number | null
    amount: number | null
  }) => (
    <WsTableRow key={line.id} tall>
      <WsTableCell first>
        <WsText size="item" weight={line.strong ? 'bold' : 'normal'}>
          {line.name}
        </WsText>
        {line.note ? (
          <WsText size="label" tone="quiet" className="block">
            {line.note}
          </WsText>
        ) : null}
      </WsTableCell>
      <WsTableCell align="right">
        <WsText size="item" tone="quiet" numeric>
          {line.qty}
        </WsText>
      </WsTableCell>
      <WsTableCell align="right">
        <WsText size="item" numeric>
          {plain(line.price)}
        </WsText>
      </WsTableCell>
      <WsTableCell align="right" last>
        <WsText size="item" weight="bold" numeric>
          {plain(line.amount)}
        </WsText>
      </WsTableCell>
    </WsTableRow>
  )

  return (
    <WsTable
      columns={[
        { key: 'item', label: t('cashier:columns.item') },
        { key: 'qty', label: t('cashier:columns.qty'), align: 'right' },
        { key: 'price', label: t('cashier:columns.unitPrice'), align: 'right' },
        { key: 'amount', label: t('cashier:columns.amount'), align: 'right' },
      ]}
    >
      {items.map((it) =>
        row({
          id: it.id,
          name: it.name,
          strong: it.kind === 'room',
          qty:
            it.kind === 'room'
              ? units(it.quantity, perDay)
              : String(it.quantity),
          price: it.unit_price,
          amount: it.amount,
        }),
      )}
      {(room?.lines ?? []).map((l) =>
        row({
          id: `room-${l.bed_stay_id}`,
          name: [l.room_name, l.bed_label].filter(Boolean).join(' · '),
          note: roomNote,
          strong: true,
          qty: units(l.quantity, l.unit_name === 'day'),
          price: l.unit_price,
          amount: l.amount,
        }),
      )}
    </WsTable>
  )
}
