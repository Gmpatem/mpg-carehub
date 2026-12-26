import { z } from 'zod'

export const stockConfirmTransferLineSchema = z.strictObject({
  product_id: z.uuid(),
  batch_id: z.uuid(),
  sent_quantity: z.number().int().min(0),
  arrived_quantity: z.number().int().min(0),
  out_movement_id: z.uuid().nullable().optional(),
  in_movement_id: z.uuid().nullable().optional(),
})

export const stockConfirmTransferPayloadSchema = z.strictObject({
  document_id: z.uuid(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(stockConfirmTransferLineSchema).max(1000),
})

export type StockConfirmTransferPayload = z.infer<
  typeof stockConfirmTransferPayloadSchema
>
