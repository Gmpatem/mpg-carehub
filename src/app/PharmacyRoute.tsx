import { PatientFinder } from '@/features/cashier/PatientFinder'
import { QuickPatientForm } from '@/features/cashier/QuickPatientForm'
import { PharmacyPage } from '@/features/pharmacy/PharmacyPage'

const PATIENT_TOOLS = {
  Finder: PatientFinder,
  NewPatientForm: QuickPatientForm,
}

/** The pharmacy finds and registers patients the way the cashier does. */
export function PharmacyRoute() {
  return <PharmacyPage patients={PATIENT_TOOLS} />
}
