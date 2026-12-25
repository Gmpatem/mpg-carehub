import { z } from 'zod'

export const billTakeOffReturnPayloadSchema = z.strictObject({
  id: z.uuid(),
  visit_id: z.uuid(),
  takes_back_item_id: z.uuid(),
  quantity: z.number().int().min(1),
  given_at: z.iso.datetime({ offset: true }).nullable().optional(),
})

export type BillTakeOffReturnPayload = z.infer<
  typeof billTakeOffReturnPayloadSchema
>
