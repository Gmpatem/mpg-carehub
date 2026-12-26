import { z } from 'zod'

export const COUNT_DIFF_REASONS = [
  'found_after_recount',
  'given_without_record',
  'broken_or_expired',
  'not_known',
] as const

export type CountDiffReason = (typeof COUNT_DIFF_REASONS)[number]

export const stockCountLineSchema = z.strictObject({
  movement_id: z.uuid(),
  line_id: z.uuid().optional(),
  product_id: z.uuid(),
  batch_id: z.uuid(),
  batch_number: z.string().trim().max(80).nullable().optional(),
  expiry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  is_not_known: z.boolean().default(false),
  expected_quantity: z.number().int(),
  first_counted_quantity: z.number().int().min(0).optional(),
  counted_quantity: z.number().int().min(0),
  reason: z.enum(COUNT_DIFF_REASONS).nullable().optional(),
})

export const stockCountPayloadSchema = z.strictObject({
  document_id: z.uuid(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  location: z.enum(['store', 'pharmacy']),
  note: z.string().trim().max(500).nullable().optional(),
  lines: z.array(stockCountLineSchema).min(1).max(1000),
})

export type StockCountPayload = z.infer<typeof stockCountPayloadSchema>
