import { z } from 'zod'

export const pharmacyCloseShiftPayloadSchema = z.strictObject({
  id: z.uuid(),
  period_from: z.string().min(1).nullable().optional(),
  closed_at: z.string().min(1).optional(),
  note: z.string().trim().max(500).nullable().optional(),
})

export type PharmacyCloseShiftPayload = z.infer<
  typeof pharmacyCloseShiftPayloadSchema
>
