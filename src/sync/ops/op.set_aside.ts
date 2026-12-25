import { z } from 'zod'

export const opSetAsidePayloadSchema = z.strictObject({
  refused_op_id: z.uuid(),
  reason: z.string().trim().min(1).max(240),
  op_type: z.string().trim().min(1).max(64),
  op_content: z.record(z.string(), z.unknown()),
  maker_staff_id: z.uuid(),
  op_device_time: z.iso.datetime({ offset: true }),
})

export type OpSetAsidePayload = z.infer<typeof opSetAsidePayloadSchema>
