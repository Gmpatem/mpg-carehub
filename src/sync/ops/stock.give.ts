import { z } from 'zod'

export const stockGiveLineSchema = z.strictObject({
  movement_id: z.uuid(),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  is_not_known: z.boolean().default(false),
  quantity: z.number().int().min(1),
})

export const stockGivePayloadSchema = z.strictObject({
  document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  department: z.enum(['ward', 'laboratory', 'theatre', 'emergency', 'other']),
  taken_by: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(stockGiveLineSchema).min(1).max(1000),
})

export type StockGivePayload = z.infer<typeof stockGivePayloadSchema>
