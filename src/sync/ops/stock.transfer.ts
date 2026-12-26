import { z } from 'zod'

export const stockTransferLineSchema = z.strictObject({
  out_movement_id: z.uuid(),
  in_movement_id: z.uuid(),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  is_not_known: z.boolean().default(false),
  quantity: z.number().int().min(1),
})

export const stockTransferPayloadSchema = z.strictObject({
  document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  direction: z.enum(['to_pharmacy', 'to_store']),
  note: z.string().trim().max(500).nullable().optional(),
  request_id: z.uuid().nullable().optional(),
  lines: z.array(stockTransferLineSchema).min(1).max(1000),
})

export type StockTransferPayload = z.infer<typeof stockTransferPayloadSchema>
