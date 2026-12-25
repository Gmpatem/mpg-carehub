import { z } from 'zod'
import { billItemInputSchema } from '@/sync/ops/bill.add_items'

export const visitOpenPayloadSchema = z
  .strictObject({
    id: z.uuid(),
    patient_id: z.uuid().nullable(),
    visit_number: z.string().trim().min(1).max(32),
    opened_at: z.iso.datetime({ offset: true }),
    is_walk_in: z.boolean().default(false),
    buyer_name: z.string().trim().max(160).nullable().optional(),
    is_emergency: z.boolean().default(false),
    items: z.array(billItemInputSchema).max(100).default([]),
  })
  .superRefine((val, ctx) => {
    if (val.is_walk_in) {
      if (val.patient_id !== null || val.is_emergency) {
        ctx.addIssue({
          code: 'custom',
          message: 'Walk-in visits cannot specify patient_id or is_emergency',
        })
      }
    } else if (!val.patient_id || (val.buyer_name ?? null) !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Patient visits require patient_id and no buyer_name',
      })
    }
  })

export type VisitOpenPayload = z.infer<typeof visitOpenPayloadSchema>
