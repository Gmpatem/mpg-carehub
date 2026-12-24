import { z } from 'zod'
import { patientSexSchema } from '@/sync/ops/patient.create'

export const patientUpdatePayloadSchema = z.strictObject({
  id: z.uuid(),
  patient_number: z.string().trim().min(1).max(32).optional(),
  full_name: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  sex: patientSexSchema.optional(),
  birth_date: z.iso.date().nullable().optional(),
  birth_date_is_estimated: z.boolean().optional(),
  is_unknown_patient: z.boolean().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  next_of_kin: z.string().trim().max(200).nullable().optional(),
})

export type PatientUpdatePayload = z.infer<typeof patientUpdatePayloadSchema>
