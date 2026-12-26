import { z } from 'zod'

export const stockReceiveLineSchema = z.strictObject({
  movement_id: z.uuid(),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  batch_number: z.string().trim().min(1).max(80),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantity: z.number().int().min(1),
  unit_cost: z.number().int().min(0).max(2147483647).nullable().optional(),
  cost_unit_name: z.string().trim().min(1).max(60).nullable().optional(),
  cost_unit_size: z.number().int().min(1).nullable().optional(),
})

export const stockReceivePayloadSchema = z.strictObject({
  document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  supplier: z.string().trim().max(160).nullable().optional(),
  supplier_invoice: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(stockReceiveLineSchema).min(1).max(1000),
})

export type StockReceivePayload = z.infer<typeof stockReceivePayloadSchema>
