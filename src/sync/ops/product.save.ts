import { z } from 'zod'

export const productUnitInputSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(60),
  size: z.number().int().min(1),
  selling_price: z.number().int().min(0).nullable(),
  active: z.boolean().default(true),
})

export const productSavePayloadSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200),
  strength: z.string().trim().max(80).nullable().optional(),
  form: z.string().trim().max(80).nullable().optional(),
  category: z.string().trim().min(1).max(80),
  smallest_unit_name: z.string().trim().min(1).max(50),
  low_stock_level: z.number().int().min(0).default(0),
  active: z.boolean().default(true),
  units: z.array(productUnitInputSchema).min(1).max(20),
})

export type ProductSavePayload = z.infer<typeof productSavePayloadSchema>
