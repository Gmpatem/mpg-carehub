import { z } from 'zod'
import { brandColours } from '@/config/brand'

const DATA_IMAGE_PNG_OR_JPEG =
  /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/

export const clinicSavePayloadSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  short_name: z.string().trim().min(1).max(30),
  logo: z
    .string()
    .max(72000)
    .regex(DATA_IMAGE_PNG_OR_JPEG, 'Only PNG or JPG images are allowed')
    .nullable()
    .optional(),
  main_colour: z.enum(brandColours),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  receipt_footer: z.string().trim().max(240).nullable().optional(),
  paper_width: z.enum(['58', '80', 'A4']),
  default_language: z.enum(['en', 'fr']),
  unpaid_dispensing: z.enum(['warn', 'block']),
  room_charge_rule: z.enum(['per_night', 'per_day']),
  expiry_warning_days: z.number().int().min(1).max(3650),
  cash_handover_enabled: z.boolean().optional(),
  cash_handover_receiver: z
    .enum(['accountant', 'treasurer', 'both'])
    .optional(),
})

export type ClinicSavePayload = z.infer<typeof clinicSavePayloadSchema>
