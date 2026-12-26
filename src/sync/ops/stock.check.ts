import { z } from 'zod'

export const stockCheckPayloadSchema = z.strictObject({
  id: z.uuid(),
  target_kind: z.enum([
    'delivery',
    'fix_delivery',
    'transfer',
    'count',
    'remove',
    'return',
  ]),
  target_id: z.uuid(),
  verdict: z.enum(['ok', 'problem']),
  remark: z.string().trim().max(500).nullable().optional(),
})

export type StockCheckPayload = z.infer<typeof stockCheckPayloadSchema>
