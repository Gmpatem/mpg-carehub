import { z } from 'zod'

export const visitUndoDischargePayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  reason: z.string().trim().min(1).max(240),
})

export type VisitUndoDischargePayload = z.infer<
  typeof visitUndoDischargePayloadSchema
>
