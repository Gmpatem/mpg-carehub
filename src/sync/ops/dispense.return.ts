import { z } from 'zod'

export const dispenseReturnBatchSchema = z.strictObject({
  movement_id: z.uuid(),
  removed_movement_id: z.uuid().nullable().optional(),
  batch_id: z.uuid(),
  quantity: z.number().int().min(1),
})

export const dispenseReturnPayloadSchema = z.strictObject({
  id: z.uuid(),
  visit_id: z.uuid(),
  bill_item_id: z.uuid(),
  quantity: z.number().int().min(1),
  reason: z.string().trim().min(1).max(240),
  reusable: z.boolean(),
  removed_document_id: z.uuid().nullable().optional(),
  batches: z.array(dispenseReturnBatchSchema).min(1).max(50),
})

export type DispenseReturnPayload = z.infer<typeof dispenseReturnPayloadSchema>
