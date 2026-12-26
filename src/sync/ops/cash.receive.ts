import { z } from 'zod'

export const cashReceivePayloadSchema = z.strictObject({
  id: z.uuid(),
  closing_id: z.uuid(),
  amount_received: z.number().int().min(0).max(999_999_999),
  reason: z.string().trim().max(240).nullable().optional(),
  remark: z.string().trim().max(300).nullable().optional(),
  received_at: z.string().min(1).optional(),
  corrects_handover_id: z.uuid().nullable().optional(),
})

export type CashReceivePayload = z.infer<typeof cashReceivePayloadSchema>
