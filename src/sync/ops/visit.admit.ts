import { z } from 'zod'

export const visitAdmitPayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  bed_stay_id: z.uuid(),
  room_service_id: z.uuid(),
  bed_label: z.string().trim().min(1).max(40),
  admitted_at: z.iso.datetime({ offset: true }),
})

export type VisitAdmitPayload = z.infer<typeof visitAdmitPayloadSchema>
