import type * as React from 'react'
import type { PatientRecord } from '@/db/types'

/**
 * Finding and registering a patient belongs to the cashier's area. The app hands
 * both to the pharmacy, so that they look and work the same in both places.
 */
export interface PatientTools {
  Finder: React.ComponentType<{
    hospitalCode: string
    timeZone: string | null
    currency: string
    limit?: number
    showDebt?: boolean
    onPick: (patient: PatientRecord) => void
  }>
  NewPatientForm: React.ComponentType<{
    formId: string
    hospitalCode: string
    clinicId: string
    timeZone: string | null
    staffId: string
    deviceId?: string
    submitLabel?: string
    onReady: (patientId: string) => void | Promise<void>
  }>
}
