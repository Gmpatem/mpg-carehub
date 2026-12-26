import { z } from 'zod'

export const productAddPayloadSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200),
  strength: z.string().trim().max(80).nullable().optional(),
  form: z.string().trim().max(80).nullable().optional(),
  category: z.string().trim().min(1).max(80).default('Medicine'),
  smallest_unit_id: z.uuid(),
  smallest_unit_name: z.string().trim().min(1).max(60),
  pack_unit_id: z.uuid().nullable().optional(),
  pack_name: z.string().trim().max(60).nullable().optional(),
  pack_size: z.number().int().min(2).max(100_000).nullable().optional(),
  barcode_id: z.uuid().nullable().optional(),
  barcode_code: z.string().trim().max(64).nullable().optional(),
  barcode_unit_id: z.uuid().nullable().optional(),
})

export type ProductAddPayload = z.infer<typeof productAddPayloadSchema>
