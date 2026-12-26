import { normalizeHospitalCode } from '@/config/hospital'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { searchPatients } from '@/db/patients'
import type { PatientRecord, VisitRecord } from '@/db/types'

export interface AdmissionCandidate {
  patient: PatientRecord
  /** The open bill an admission can be recorded on. */
  visit: VisitRecord | null
  /** The open bill belongs to somebody who is already in a bed. */
  admitted: boolean
  balance: number
}

const MAX_CANDIDATES = 10

/** Patients for "Admit patient", those with an open bill first. */
export async function searchPatientsForAdmission(
  code: string,
  query: string,
  timeZone: string | null,
): Promise<AdmissionCandidate[]> {
  const db = getHospitalDb(normalizeHospitalCode(code))
  const patients = await searchPatients(code, query, MAX_CANDIDATES)
  const rows = await Promise.all(
    patients.map(async (patient): Promise<AdmissionCandidate> => {
      const open = await findLatestOpenVisitForPatient(
        code,
        patient.id,
        timeZone,
      )
      const admitted = Boolean(open?.admitted_at)
      const visit = open && !admitted ? open : null
      const totals = visit ? await db.visit_totals.get(visit.id) : undefined
      return { patient, visit, admitted, balance: totals?.balance ?? 0 }
    }),
  )
  return [...rows.filter((r) => r.visit), ...rows.filter((r) => !r.visit)]
}
