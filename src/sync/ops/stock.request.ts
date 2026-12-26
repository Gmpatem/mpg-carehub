import { z } from 'zod'

export const stockRequestLineSchema = z.strictObject({
  product_id: z.uuid(),
  quantity: z.number().int().min(1),
})

export const stockRequestPayloadSchema = z.strictObject({
  id: z.uuid(),
  lines: z.array(stockRequestLineSchema).min(1).max(100),
  note: z.string().trim().max(500).nullable().optional(),
})

export type StockRequestPayload = z.infer<typeof stockRequestPayloadSchema>
