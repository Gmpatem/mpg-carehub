import type { BillDraftUnit } from '@/rules/billDraft'

export interface BillTableRow {
  id: string
  isDraft: boolean
  kind: 'service' | 'product' | 'room'
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  units?: BillDraftUnit[]
  quantity: number
  unitPrice: number | null
  amount: number | null
  givenAt: string | null
  createdAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  takesBackItemId: string | null
  hasReturnLine: boolean
  netDispensedSmallest: number
  returnedNotTakenOffUnits: number
  isPending: boolean
  isRejected: boolean
  /** Room of a patient who is still in the bed: it goes on counting. */
  isAccrued: boolean
  /** Batches handed over by the pharmacy, as one line of text. */
  givenBatches: string | null
}
