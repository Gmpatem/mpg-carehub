import type { BillDetailData } from '@/db/cashier'
import type { BillItemRecord } from '@/db/types'
import type { BillTableRow } from '@/features/cashier/cashierWorkspaceTypes'
import type { RoomChargeLine } from '@/rules/admission'
import type { BillDraftLine } from '@/rules/billDraft'
import { computeLeftToDispense } from '@/rules/stock'

const PLAIN_ROW = {
  isDraft: false,
  cancelledAt: null,
  cancelReason: null,
  takesBackItemId: null,
  hasReturnLine: false,
  netDispensedSmallest: 0,
  returnedNotTakenOffUnits: 0,
  isPending: false,
  isRejected: false,
  isAccrued: false,
  givenBatches: null,
}

function sumBy<T>(
  list: readonly T[],
  keyOf: (item: T) => string,
  amountOf: (item: T) => number,
): Map<string, number> {
  const sums = new Map<string, number>()
  for (const item of list) {
    sums.set(keyOf(item), (sums.get(keyOf(item)) ?? 0) + amountOf(item))
  }
  return sums
}

/** Saved rows, rows typed but not saved, and the room so far, in that order. */
export function billTableRows({
  detail,
  draftLines,
  roomLines,
  nameOfItem,
}: {
  detail: BillDetailData | null | undefined
  draftLines: readonly BillDraftLine[]
  /** Room of a patient who is still in a bed. */
  roomLines: readonly RoomChargeLine[]
  nameOfItem: (item: BillItemRecord) => string
}): BillTableRow[] {
  const savedItems = detail?.billItems ?? []
  const dispenses = detail?.dispenses ?? []
  const takenOff = sumBy(
    savedItems.filter((i) => !i.cancelled_at && i.takes_back_item_id),
    (i) => i.takes_back_item_id ?? '',
    (i) => Math.abs(i.quantity),
  )
  const given = sumBy(
    dispenses.filter((d) => d.kind === 'dispense'),
    (d) => d.bill_item_id,
    (d) => d.quantity,
  )
  const returned = sumBy(
    dispenses.filter((d) => d.kind !== 'dispense'),
    (d) => d.bill_item_id,
    (d) => d.quantity,
  )

  const saved = savedItems.map((item): BillTableRow => {
    const left =
      item.kind === 'product' && !item.takes_back_item_id && !item.cancelled_at
        ? computeLeftToDispense({
            itemQuantity: item.quantity,
            unitSize: item.unit_size,
            takenOffUnits: takenOff.get(item.id) ?? 0,
            dispensedSmallest: given.get(item.id) ?? 0,
            returnedSmallest: returned.get(item.id) ?? 0,
          })
        : null
    return {
      ...PLAIN_ROW,
      id: item.id,
      kind: item.kind,
      name: nameOfItem(item),
      unitName: item.unit_name,
      unitSize: item.unit_size,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      amount: item.amount,
      givenAt: item.given_at,
      createdAt: item.created_at,
      cancelledAt: item.cancelled_at,
      cancelReason: item.cancel_reason,
      takesBackItemId: item.takes_back_item_id ?? null,
      hasReturnLine: takenOff.has(item.id),
      netDispensedSmallest: left?.netDispensedSmallest ?? 0,
      returnedNotTakenOffUnits: left?.returnedNotTakenOffUnits ?? 0,
      isPending: detail?.pendingItemIds.has(item.id) ?? false,
      isRejected: detail?.rejectedItemIds.has(item.id) ?? false,
      givenBatches: detail?.dispensedBatchesByItemId[item.id] ?? null,
    }
  })

  const drafts = draftLines.map((line): BillTableRow => ({
    ...PLAIN_ROW,
    id: line.id,
    isDraft: true,
    kind: line.kind,
    name: line.name,
    unitId: line.unit_id,
    unitName: line.unit_name,
    unitSize: line.unit_size,
    units: line.units,
    quantity: line.quantity,
    unitPrice: line.unit_price,
    amount: line.unit_price !== null ? line.unit_price * line.quantity : null,
    givenAt: line.given_at,
    createdAt: null,
  }))

  const rooms = roomLines.map((line): BillTableRow => ({
    ...PLAIN_ROW,
    id: `room-so-far:${line.bed_stay_id}`,
    isAccrued: true,
    kind: 'room',
    name: [line.room_name, line.bed_label].filter(Boolean).join(' · '),
    unitName: line.unit_name,
    unitSize: 1,
    quantity: line.quantity,
    unitPrice: line.unit_price,
    amount: line.amount,
    givenAt: line.started_at,
    createdAt: line.started_at,
  }))

  return [...saved, ...drafts, ...rooms]
}
