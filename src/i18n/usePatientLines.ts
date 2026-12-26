import { useTranslation } from 'react-i18next'
import type { PatientRecord } from '@/db/types'
import { ageFromBirthDate } from '@/rules/patients'

/** The short lines about a person that the list, the record and pop-ups share. */
export function usePatientLines(timeZone: string | null) {
  const { t } = useTranslation('patients')

  const sexAgeParts = (patient: PatientRecord): string[] => {
    if (patient.is_unknown_patient) return []
    const age = ageFromBirthDate(patient.birth_date, new Date(), timeZone)
    return [
      patient.sex === 'female'
        ? t('patients:sexFemale')
        : patient.sex === 'male'
          ? t('patients:sexMale')
          : '',
      age
        ? t(
            age.unit === 'months' ? 'patients:ageMonths' : 'patients:ageYears',
            { count: age.value },
          )
        : '',
    ].filter(Boolean)
  }

  return {
    nameOf: (patient: PatientRecord) =>
      patient.is_unknown_patient
        ? t('patients:unknownPatient')
        : patient.full_name,
    sexAgeLine: (patient: PatientRecord) => sexAgeParts(patient).join(' · '),
    numberSexAgeLine: (patient: PatientRecord) =>
      [patient.patient_number, sexAgeParts(patient).join(', ')]
        .filter(Boolean)
        .join(' · '),
  }
}
