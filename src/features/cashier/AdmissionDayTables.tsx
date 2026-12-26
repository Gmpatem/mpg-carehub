import { useTranslation } from 'react-i18next'
import {
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import type { BillItemRecord } from '@/db/types'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import type { RoomChargeResult } from '@/rules/admission'

interface DayLine {
  id: string
  name: string
  qty: string
  amount: number | null
}

/** Bill of an admitted patient by day, newest first, the room so far today. */
export function AdmissionDayTables({
  items,
  room,
  currency,
  timeZone,
  dayLabel,
}: {
  items: readonly BillItemRecord[]
  room: RoomChargeResult | null
  currency: string
  timeZone: string | null
  dayLabel: (iso: string) => string
}) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const days = new Map<string, DayLine[]>()
  const add = (day: string, line: DayLine) => {
    days.set(day, [...(days.get(day) ?? []), line])
  }
  for (const it of items) {
    const at = new Date(it.given_at ?? it.created_at)
    add(todayIsoDateInTimeZone(at, timeZone), {
      id: it.id,
      name: it.name,
      qty: String(it.quantity),
      amount: it.amount,
    })
  }
  for (const line of room?.lines ?? []) {
    add(todayIsoDateInTimeZone(new Date(), timeZone), {
      id: `room-${line.bed_stay_id}`,
      name: t('patients:admittedWs.roomAccrued', {
        place: [line.room_name, line.bed_label].filter(Boolean).join(' · '),
      }),
      qty: t(
        line.unit_name === 'day' ? 'cashier:bill.days' : 'cashier:bill.nights',
        { count: line.quantity },
      ),
      amount: line.amount,
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {Array.from(days.entries())
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([day, lines]) => (
          <WsTable
            key={day}
            columns={[
              { key: 'item', label: dayLabel(`${day}T12:00:00Z`) },
              { key: 'qty', label: t('cashier:columns.qty'), align: 'right' },
              {
                key: 'amount',
                label: t('cashier:columns.amount'),
                align: 'right',
              },
            ]}
          >
            {lines.map((line) => (
              <WsTableRow key={line.id}>
                <WsTableCell first>
                  <WsText size="item">{line.name}</WsText>
                </WsTableCell>
                <WsTableCell align="right" className="w-1/4">
                  <WsText size="item" tone="quiet" numeric>
                    {line.qty}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right" last className="w-1/3">
                  <WsText size="item" weight="bold" numeric>
                    {line.amount === null
                      ? '—'
                      : formatMoney(
                          line.amount,
                          currency,
                          i18n.language,
                          false,
                        )}
                  </WsText>
                </WsTableCell>
              </WsTableRow>
            ))}
          </WsTable>
        ))}
    </div>
  )
}
