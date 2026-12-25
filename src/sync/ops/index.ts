import { barcodeLinkPayloadSchema } from '@/sync/ops/barcode.link'
import { billAddItemsPayloadSchema } from '@/sync/ops/bill.add_items'
import { billCancelItemPayloadSchema } from '@/sync/ops/bill.cancel_item'
import { billSetPricePayloadSchema } from '@/sync/ops/bill.set_price'
import { cashClosePayloadSchema } from '@/sync/ops/cash.close'
import { clinicSavePayloadSchema } from '@/sync/ops/clinic.save'
import { opSetAsidePayloadSchema } from '@/sync/ops/op.set_aside'
import { patientCreatePayloadSchema } from '@/sync/ops/patient.create'
import { patientUpdatePayloadSchema } from '@/sync/ops/patient.update'
import { paymentCorrectPayloadSchema } from '@/sync/ops/payment.correct'
import { paymentRecordPayloadSchema } from '@/sync/ops/payment.record'
import { paymentRefundPayloadSchema } from '@/sync/ops/payment.refund'
import { productSavePayloadSchema } from '@/sync/ops/product.save'
import { serviceSavePayloadSchema } from '@/sync/ops/service.save'
import { visitMovePayloadSchema } from '@/sync/ops/visit.move'
import { visitOpenPayloadSchema } from '@/sync/ops/visit.open'

export { OP_REASONS, type OpReasonCode } from '@/sync/ops/reasons'

export const OP_PAYLOAD_SCHEMAS = {
  'patient.create': patientCreatePayloadSchema,
  'patient.update': patientUpdatePayloadSchema,
  'visit.open': visitOpenPayloadSchema,
  'visit.move': visitMovePayloadSchema,
  'bill.add_items': billAddItemsPayloadSchema,
  'bill.cancel_item': billCancelItemPayloadSchema,
  'bill.set_price': billSetPricePayloadSchema,
  'payment.record': paymentRecordPayloadSchema,
  'payment.refund': paymentRefundPayloadSchema,
  'payment.correct': paymentCorrectPayloadSchema,
  'cash.close': cashClosePayloadSchema,
  'service.save': serviceSavePayloadSchema,
  'product.save': productSavePayloadSchema,
  'barcode.link': barcodeLinkPayloadSchema,
  'clinic.save': clinicSavePayloadSchema,
  'op.set_aside': opSetAsidePayloadSchema,
} as const

export type SupportedOpType = keyof typeof OP_PAYLOAD_SCHEMAS
export type SupportedPart1OpType = SupportedOpType

export function parseOpPayload<T extends SupportedOpType>(
  type: T,
  payload: unknown,
) {
  return OP_PAYLOAD_SCHEMAS[type].safeParse(payload)
}
