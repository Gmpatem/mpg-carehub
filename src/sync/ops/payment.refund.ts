import { z } from 'zod'

export const paymentRefundPayloadSchema = z.strictObject({
  id: z.uuid(),
  visit_id: z.uuid(),
  corrects_payment_id: z.uuid(),
  receipt_number: z.string().trim().min(1).max(40),
  method: z.string().trim().min(1).max(40).optional(),
  amount: z.number().int().min(1).max(2147483647),
  reason: z.string().trim().min(1).max(240),
  taken_at: z.iso.datetime({ offset: true }),
})

export type PaymentRefundPayload = z.infer<typeof paymentRefundPayloadSchema>
