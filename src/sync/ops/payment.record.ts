import { z } from 'zod'

export const paymentRecordPayloadSchema = z.strictObject({
  id: z.uuid(),
  visit_id: z.uuid(),
  receipt_number: z.string().trim().min(1).max(40),
  kind: z.enum(['payment', 'deposit']),
  method: z.string().trim().min(1).max(40),
  amount: z.number().int().min(1).max(2147483647),
  reference: z.string().trim().max(120).nullable().optional(),
  taken_at: z.iso.datetime({ offset: true }),
})

export type PaymentRecordPayload = z.infer<typeof paymentRecordPayloadSchema>
