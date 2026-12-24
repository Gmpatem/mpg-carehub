import { z } from 'zod'

export const barcodeLinkPayloadSchema = z.strictObject({
  id: z.uuid(),
  product_id: z.uuid(),
  unit_id: z.uuid(),
  code: z.string().trim().min(1).max(48),
  active: z.boolean().default(true),
})

export type BarcodeLinkPayload = z.infer<typeof barcodeLinkPayloadSchema>
