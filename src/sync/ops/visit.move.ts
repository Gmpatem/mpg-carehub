import { z } from 'zod'

export const visitMovePayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  target_patient_id: z.uuid(),
})

export type VisitMovePayload = z.infer<typeof visitMovePayloadSchema>
