import { z } from 'zod'

export const visitChangeBedPayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  new_bed_stay_id: z.uuid(),
  room_service_id: z.uuid(),
  bed_label: z.string().trim().min(1).max(40),
  changed_at: z.iso.datetime({ offset: true }),
})

export type VisitChangeBedPayload = z.infer<typeof visitChangeBedPayloadSchema>
