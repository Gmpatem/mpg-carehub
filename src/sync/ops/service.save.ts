import { z } from 'zod'

export const serviceCategorySchema = z.enum([
  'consultation',
  'lab',
  'procedure',
  'room',
  'other',
])

export const serviceSavePayloadSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200),
  category: serviceCategorySchema,
  price: z.number().int().min(0).nullable(),
  active: z.boolean().default(true),
})

export type ServiceSavePayload = z.infer<typeof serviceSavePayloadSchema>
