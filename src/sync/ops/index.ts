import { barcodeLinkPayloadSchema } from '@/sync/ops/barcode.link'
import { billAddItemsPayloadSchema } from '@/sync/ops/bill.add_items'
import { billCancelItemPayloadSchema } from '@/sync/ops/bill.cancel_item'
import { billSetPricePayloadSchema } from '@/sync/ops/bill.set_price'
import { billTakeOffReturnPayloadSchema } from '@/sync/ops/bill.take_off_return'
import { cashClosePayloadSchema } from '@/sync/ops/cash.close'
import { cashReceivePayloadSchema } from '@/sync/ops/cash.receive'
import { clinicSavePayloadSchema } from '@/sync/ops/clinic.save'
import { dispenseRecordPayloadSchema } from '@/sync/ops/dispense.record'
import { dispenseReturnPayloadSchema } from '@/sync/ops/dispense.return'
import { issueResolvePayloadSchema } from '@/sync/ops/issue.resolve'
import {
  priceListConfirmPayloadSchema,
  priceListEnterPayloadSchema,
  priceListLetCountPayloadSchema,
  priceListRefusePayloadSchema,
  priceListTakeBackPayloadSchema,
  staffRequestApprovePayloadSchema,
  staffRequestAskPayloadSchema,
  staffRequestKeepPayloadSchema,
  staffRequestRefusePayloadSchema,
  staffRequestUndoPayloadSchema,
} from '@/sync/ops/officeDecisions'
import { opSetAsidePayloadSchema } from '@/sync/ops/op.set_aside'
import { patientCreatePayloadSchema } from '@/sync/ops/patient.create'
import { patientUpdatePayloadSchema } from '@/sync/ops/patient.update'
import { paymentCorrectPayloadSchema } from '@/sync/ops/payment.correct'
import { paymentRecordPayloadSchema } from '@/sync/ops/payment.record'
import { paymentRefundPayloadSchema } from '@/sync/ops/payment.refund'
import { pharmacyCloseShiftPayloadSchema } from '@/sync/ops/pharmacy.close_shift'
import { productAddPayloadSchema } from '@/sync/ops/product.add'
import { productSavePayloadSchema } from '@/sync/ops/product.save'
import { serviceSavePayloadSchema } from '@/sync/ops/service.save'
import { stockCheckPayloadSchema } from '@/sync/ops/stock.check'
import { stockCloseRequestPayloadSchema } from '@/sync/ops/stock.close_request'
import { stockConfirmTransferPayloadSchema } from '@/sync/ops/stock.confirm_transfer'
import { stockCountPayloadSchema } from '@/sync/ops/stock.count'
import { stockFixDeliveryPayloadSchema } from '@/sync/ops/stock.fix_delivery'
import { stockGivePayloadSchema } from '@/sync/ops/stock.give'
import { stockOpeningPayloadSchema } from '@/sync/ops/stock.opening'
import { stockReceivePayloadSchema } from '@/sync/ops/stock.receive'
import { stockRemovePayloadSchema } from '@/sync/ops/stock.remove'
import { stockRequestPayloadSchema } from '@/sync/ops/stock.request'
import { stockTransferPayloadSchema } from '@/sync/ops/stock.transfer'
import { visitAdmitPayloadSchema } from '@/sync/ops/visit.admit'
import { visitChangeBedPayloadSchema } from '@/sync/ops/visit.change_bed'
import { visitDischargePayloadSchema } from '@/sync/ops/visit.discharge'
import { visitMovePayloadSchema } from '@/sync/ops/visit.move'
import { visitOpenPayloadSchema } from '@/sync/ops/visit.open'
import { visitUndoDischargePayloadSchema } from '@/sync/ops/visit.undo_discharge'

export { OP_REASONS, type OpReasonCode } from '@/sync/ops/reasons'

export const OP_PAYLOAD_SCHEMAS = {
  'patient.create': patientCreatePayloadSchema,
  'patient.update': patientUpdatePayloadSchema,
  'visit.open': visitOpenPayloadSchema,
  'visit.move': visitMovePayloadSchema,
  'visit.admit': visitAdmitPayloadSchema,
  'visit.change_bed': visitChangeBedPayloadSchema,
  'visit.discharge': visitDischargePayloadSchema,
  'visit.undo_discharge': visitUndoDischargePayloadSchema,
  'bill.add_items': billAddItemsPayloadSchema,
  'bill.cancel_item': billCancelItemPayloadSchema,
  'bill.take_off_return': billTakeOffReturnPayloadSchema,
  'bill.set_price': billSetPricePayloadSchema,
  'payment.record': paymentRecordPayloadSchema,
  'payment.refund': paymentRefundPayloadSchema,
  'payment.correct': paymentCorrectPayloadSchema,
  'cash.close': cashClosePayloadSchema,
  'cash.receive': cashReceivePayloadSchema,
  'pharmacy.close_shift': pharmacyCloseShiftPayloadSchema,
  'dispense.record': dispenseRecordPayloadSchema,
  'dispense.return': dispenseReturnPayloadSchema,
  'stock.receive': stockReceivePayloadSchema,
  'stock.fix_delivery': stockFixDeliveryPayloadSchema,
  'stock.transfer': stockTransferPayloadSchema,
  'stock.confirm_transfer': stockConfirmTransferPayloadSchema,
  'stock.request': stockRequestPayloadSchema,
  'stock.close_request': stockCloseRequestPayloadSchema,
  'stock.give': stockGivePayloadSchema,
  'stock.remove': stockRemovePayloadSchema,
  'stock.count': stockCountPayloadSchema,
  'stock.check': stockCheckPayloadSchema,
  'stock.opening': stockOpeningPayloadSchema,
  'service.save': serviceSavePayloadSchema,
  'product.save': productSavePayloadSchema,
  'product.add': productAddPayloadSchema,
  'barcode.link': barcodeLinkPayloadSchema,
  'clinic.save': clinicSavePayloadSchema,
  'issue.resolve': issueResolvePayloadSchema,
  'op.set_aside': opSetAsidePayloadSchema,
  'price_list.enter': priceListEnterPayloadSchema,
  'price_list.confirm': priceListConfirmPayloadSchema,
  'price_list.refuse': priceListRefusePayloadSchema,
  'price_list.take_back': priceListTakeBackPayloadSchema,
  'price_list.let_count': priceListLetCountPayloadSchema,
  'staff_request.ask': staffRequestAskPayloadSchema,
  'staff_request.approve': staffRequestApprovePayloadSchema,
  'staff_request.refuse': staffRequestRefusePayloadSchema,
  'staff_request.keep': staffRequestKeepPayloadSchema,
  'staff_request.undo': staffRequestUndoPayloadSchema,
} as const

export type SupportedOpType = keyof typeof OP_PAYLOAD_SCHEMAS
export type SupportedPart1OpType = SupportedOpType

export function parseOpPayload<T extends SupportedOpType>(
  type: T,
  payload: unknown,
) {
  return OP_PAYLOAD_SCHEMAS[type].safeParse(payload)
}
