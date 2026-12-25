import { barcodeLinkPayloadSchema } from '@/sync/ops/barcode.link'
import { clinicSavePayloadSchema } from '@/sync/ops/clinic.save'
import { opSetAsidePayloadSchema } from '@/sync/ops/op.set_aside'
import { patientCreatePayloadSchema } from '@/sync/ops/patient.create'
import { patientUpdatePayloadSchema } from '@/sync/ops/patient.update'
import { productSavePayloadSchema } from '@/sync/ops/product.save'
import { serviceSavePayloadSchema } from '@/sync/ops/service.save'

export { OP_REASONS, type OpReasonCode } from '@/sync/ops/reasons'

export const OP_PAYLOAD_SCHEMAS = {
  'patient.create': patientCreatePayloadSchema,
  'patient.update': patientUpdatePayloadSchema,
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
