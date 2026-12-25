import { z } from 'zod'

export const billCancelItemPayloadSchema = z.strictObject({
  bill_item_id: z.uuid(),
  reason: z.string().trim().min(1).max(240),
})

export type BillCancelItemPayload = z.infer<typeof billCancelItemPayloadSchema>
