import { z } from 'zod'
import { billItemInputSchema } from '@/sync/ops/bill.add_items'

export const dispenseBatchAllocationSchema = z.strictObject({
  movement_id: z.uuid(),
  batch_id: z.uuid(),
  is_not_known: z.boolean().default(false),
  quantity: z.number().int().min(1),
})

export const dispenseLineSchema = z.strictObject({
  id: z.uuid(),
  bill_item_id: z.uuid(),
  quantity: z.number().int().min(1),
  batches: z.array(dispenseBatchAllocationSchema).min(1).max(50),
})

export const dispenseRecordPayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  given_at: z.iso.datetime({ offset: true }).optional(),
  items: z.array(billItemInputSchema).max(100).default([]),
  dispenses: z.array(dispenseLineSchema).min(1).max(100),
})

export type DispenseRecordPayload = z.infer<typeof dispenseRecordPayloadSchema>
