import { z } from 'zod'
import { billItemInputSchema } from '@/sync/ops/bill.add_items'

export const inlineUnknownPatientSchema = z.strictObject({
  id: z.uuid(),
  patient_number: z.string().trim().min(1).max(32),
  full_name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(40).nullable().optional(),
  sex: z.enum(['male', 'female', 'unknown']),
  birth_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  birth_date_is_estimated: z.boolean().default(false),
  is_unknown_patient: z.literal(true),
})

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
    patient: inlineUnknownPatientSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.is_walk_in) {
      if (
        val.patient_id !== null ||
        val.is_emergency ||
        (val.patient ?? null) !== null
      ) {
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
    if (val.patient) {
      if (!val.is_emergency || val.patient.id !== val.patient_id) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Inline patient is allowed only for an emergency unknown patient visit',
        })
      }
    }
  })

export type VisitOpenPayload = z.infer<typeof visitOpenPayloadSchema>
