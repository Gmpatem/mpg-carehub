import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillItemRecord } from '@/db/types'
import { formatDate } from '@/lib/format'
import type { RoomChargeLine } from '@/rules/admission'

/** Names a room row with its nights or days and the dates of the stay. */
export function useRoomLineName(timeZone: string | null) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language

  const describe = useCallback(
    (name: string, line: RoomChargeLine, quantity: number, end: string) => {
      const units = t(
        line.unit_name === 'night'
          ? 'cashier:bill.nights'
          : 'cashier:bill.days',
        { count: quantity },
      )
      const range = t('cashier:paper.dateRange', {
        start: formatDate(line.started_at, lang, timeZone),
        end: formatDate(end, lang, timeZone),
      })
      return `${name} — ${units} (${range})`
    },
    [t, lang, timeZone],
  )

  /** A stay that still counts. */
  const nameOfStay = useCallback(
    (line: RoomChargeLine) =>
      describe(
        [line.room_name, line.bed_label].filter(Boolean).join(', '),
        line,
        line.quantity,
        line.ended_at ?? new Date().toISOString(),
      ),
    [describe],
  )

  /** A row saved at discharge. */
  const nameOfItem = useCallback(
    (item: BillItemRecord, lines: readonly RoomChargeLine[]) => {
      if (item.kind !== 'room') return item.name
      const sameRoom = lines.filter(
        (l) => l.room_service_id === item.service_id,
      )
      const line =
        sameRoom.find(
          (l) =>
            l.quantity === item.quantity &&
            [l.room_name, l.bed_label].filter(Boolean).join(', ') === item.name,
        ) ??
        sameRoom.find((l) => l.quantity === item.quantity) ??
        sameRoom[0]
      if (!line) return item.name
      return describe(
        item.name,
        line,
        item.quantity,
        line.ended_at ?? item.given_at ?? new Date().toISOString(),
      )
    },
    [describe],
  )

  return { nameOfStay, nameOfItem }
}
