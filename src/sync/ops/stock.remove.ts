import { z } from 'zod'

export const stockRemovePayloadSchema = z
  .strictObject({
    document_id: z.uuid(),
    movement_id: z.uuid(),
    doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    product_id: z.uuid(),
    batch_id: z.uuid(),
    location: z.enum(['store', 'pharmacy']),
    quantity: z.number().int().min(1),
    reason: z.enum([
      'expired',
      'damaged',
      'lost',
      'sent_back_to_supplier',
      'other',
    ]),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      (val.reason === 'other' || val.reason === 'sent_back_to_supplier') &&
      !(val.note ?? '').trim()
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          val.reason === 'sent_back_to_supplier'
            ? 'Supplier name is required'
            : 'Other removal reason requires a short note',
      })
    }
  })

export type StockRemovePayload = z.infer<typeof stockRemovePayloadSchema>
