import { z } from 'zod'

export const stockOpeningQuantitySchema = z.strictObject({
  movement_id: z.uuid(),
  location: z.enum(['store', 'pharmacy']),
  quantity: z.number().int().min(0),
})

export const stockOpeningPayloadSchema = z.strictObject({
  document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  batch_number: z.string().trim().max(80).nullable().optional(),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantities: z.array(stockOpeningQuantitySchema).min(1).max(2),
})

export type StockOpeningPayload = z.infer<typeof stockOpeningPayloadSchema>
