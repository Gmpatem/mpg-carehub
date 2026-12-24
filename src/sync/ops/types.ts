import { z } from 'zod'

export const opEnvelopeSchema = z.strictObject({
  op_id: z.uuid(),
  type: z.string().trim().min(1).max(64),
  device_id: z.uuid(),
  created_at: z.iso.datetime(),
  payload: z.record(z.string(), z.unknown()),
})

export type OpEnvelope = z.infer<typeof opEnvelopeSchema>

export const pushOpsBatchSchema = z.strictObject({
  ops: z.array(opEnvelopeSchema).min(1).max(50),
})

export type PushOpsBatch = z.infer<typeof pushOpsBatchSchema>
