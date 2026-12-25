import { z } from 'zod'

export const billItemInputSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(['service', 'product']),
    service_id: z.uuid().nullable(),
    product_id: z.uuid().nullable(),
    name: z.string().trim().min(1).max(200),
    unit_name: z.string().trim().min(1).max(60),
    unit_size: z.number().int().min(1),
    quantity: z.number().int().min(1),
    unit_price: z.number().int().min(0).max(2147483647).nullable(),
    amount: z.number().int().min(0).max(2147483647).nullable(),
    given_at: z.iso.datetime({ offset: true }).nullable(),
  })
  .superRefine((item, ctx) => {
    if (item.kind === 'service') {
      if (
        !item.service_id ||
        item.product_id !== null ||
        item.unit_size !== 1
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Service items must specify service_id and unit_size 1',
        })
      }
    } else if (!item.product_id || item.service_id !== null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Product items must specify product_id',
      })
    }
    if (item.unit_price === null) {
      if (item.amount !== null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Unpriced items must have null amount',
        })
      }
    } else if (
      item.amount === null ||
      item.unit_price * item.quantity !== item.amount
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Item amount must equal quantity times unit_price',
      })
    }
  })

export type BillItemInput = z.infer<typeof billItemInputSchema>

export const billAddItemsPayloadSchema = z.strictObject({
  visit_id: z.uuid(),
  items: z.array(billItemInputSchema).min(1).max(100),
})

export type BillAddItemsPayload = z.infer<typeof billAddItemsPayloadSchema>
