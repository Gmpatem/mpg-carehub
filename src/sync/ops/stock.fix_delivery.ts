import { z } from 'zod'

export const stockFixDeliveryLineSchema = z.strictObject({
  movement_id: z.uuid(),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  batch_number: z.string().trim().max(100).nullable().optional(),
  expiry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  expected_quantity: z.number().int().min(0),
  right_quantity: z.number().int().min(0),
  unit_cost: z.number().int().min(0).max(99_999_999).nullable().optional(),
  cost_unit_name: z.string().trim().max(60).nullable().optional(),
  cost_unit_size: z.number().int().min(1).nullable().optional(),
})

export const stockFixDeliveryPayloadSchema = z.strictObject({
  document_id: z.uuid(),
  fixes_document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().min(1).max(500),
  lines: z.array(stockFixDeliveryLineSchema).min(1).max(100),
})

export type StockFixDeliveryPayload = z.infer<
  typeof stockFixDeliveryPayloadSchema
>
