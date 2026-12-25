import { z } from 'zod'

export const cashClosePayloadSchema = z.strictObject({
  id: z.uuid(),
  closed_at: z.iso.datetime({ offset: true }),
  counted_cash: z.number().int().min(0).max(2147483647),
  note: z.string().trim().max(500).nullable().optional(),
  payment_ids: z.array(z.uuid()).min(1).max(5000),
})

export type CashClosePayload = z.infer<typeof cashClosePayloadSchema>
