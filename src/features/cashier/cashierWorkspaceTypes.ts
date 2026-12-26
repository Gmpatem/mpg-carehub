import type { ProductUnitRecord } from '@/db/types'

export interface DraftBillItem {
  id: string
  kind: 'service' | 'product'
  service_id: string | null
  product_id: string | null
  name: string
  unit_id?: string
  unit_name: string
  unit_size: number
  units?: ProductUnitRecord[]
  quantity: number
  unit_price: number | null
  given_at: string | null
}

export interface BillTableRow {
  id: string
  isDraft: boolean
  kind: 'service' | 'product' | 'room'
  productId?: string | null
  name: string
  unitId?: string
  unitName: string
  unitSize: number
  units?: ProductUnitRecord[]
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
}

export interface PendingVisitMeta {
  patient_id: string | null
  is_walk_in: boolean
  buyer_name: string | null
  is_emergency: boolean
  opened_at?: string
}
