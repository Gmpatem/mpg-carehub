import { z } from 'zod'

export const visitDischargePayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  discharged_at: z.iso.datetime({ offset: true }),
})

export type VisitDischargePayload = z.infer<typeof visitDischargePayloadSchema>
