import { z } from 'zod'

export const billSetPricePayloadSchema = z.strictObject({
  bill_item_id: z.uuid(),
  unit_price: z.number().int().min(0).max(2147483647),
})

export type BillSetPricePayload = z.infer<typeof billSetPricePayloadSchema>
