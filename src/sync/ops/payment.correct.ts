import { z } from 'zod'

export const paymentCorrectPayloadSchema = z
  .strictObject({
    visit_id: z.uuid(),
    corrects_payment_id: z.uuid(),
    correction_payment_id: z.uuid(),
    correction_receipt_number: z.string().trim().min(1).max(40),
    new_payment_id: z.uuid().nullable(),
    new_receipt_number: z.string().trim().min(1).max(40).nullable(),
    new_method: z.string().trim().max(40),
    new_amount: z.number().int().min(0).max(2147483647),
    new_reference: z.string().trim().max(120).nullable().optional(),
    reason: z.string().trim().min(1).max(240),
  })
  .superRefine((val, ctx) => {
    if (val.new_amount === 0) {
      if (val.new_payment_id !== null || val.new_receipt_number !== null) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Zero-amount correction must have null new_payment_id and new_receipt_number',
        })
      }
    } else if (
      !val.new_payment_id ||
      !val.new_receipt_number ||
      !val.new_method ||
      val.correction_payment_id === val.new_payment_id ||
      val.correction_receipt_number === val.new_receipt_number
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Non-zero correction requires distinct replacement payment and receipt',
      })
    }
  })

export type PaymentCorrectPayload = z.infer<typeof paymentCorrectPayloadSchema>
