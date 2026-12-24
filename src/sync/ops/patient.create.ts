import { z } from 'zod'

export const patientSexSchema = z.enum(['male', 'female', 'unknown'])

export const patientCreatePayloadSchema = z.strictObject({
  id: z.uuid(),
  patient_number: z.string().trim().min(1).max(32),
  full_name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(40).nullable().optional(),
  sex: patientSexSchema,
  birth_date: z.iso.date().nullable().optional(),
  birth_date_is_estimated: z.boolean().default(false),
  is_unknown_patient: z.boolean().default(false),
  address: z.string().trim().max(240).nullable().optional(),
  next_of_kin: z.string().trim().max(200).nullable().optional(),
})

export type PatientCreatePayload = z.infer<typeof patientCreatePayloadSchema>
