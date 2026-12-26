import { z } from 'zod'

export const stockCloseRequestPayloadSchema = z.strictObject({
  request_id: z.uuid(),
  reason: z.string().trim().min(1).max(240),
})

export type StockCloseRequestPayload = z.infer<
  typeof stockCloseRequestPayloadSchema
>
