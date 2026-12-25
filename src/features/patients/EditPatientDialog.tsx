import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { Notice } from '@/components/shared/Notice'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { PatientRecord } from '@/db/types'
import { findSharedPhonePatient } from '@/db/patients'
import { updatePatientOp } from '@/features/patients/patientOps'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { ageFromBirthDate, birthDateFromAge } from '@/rules/patients'

export interface EditPatientDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  clinicId: string
  staffId?: string
  patient: PatientRecord
  onSaved: () => void
}

export function EditPatientDialog({
  open,
  onOpenChange,
  hospitalCode,
  clinicId,
  staffId,
  patient,
  onSaved,
}: EditPatientDialogProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const { submitting, runLocked } = useSubmitLock()

  const initialAge = ageFromBirthDate(patient.birth_date)
  const [fullName, setFullName] = useState(
    patient.is_unknown_patient ? '' : patient.full_name,
  )
  const [phone, setPhone] = useState(patient.phone ?? '')
  const [sex, setSex] = useState<'female' | 'male' | ''>(
    patient.sex === 'female' || patient.sex === 'male' ? patient.sex : '',
  )
  const [age, setAge] = useState(initialAge ? String(initialAge.value) : '')
  const [ageUnit, setAgeUnit] = useState<'years' | 'months'>(
    initialAge?.unit ?? 'years',
  )
  const [ageDirty, setAgeDirty] = useState(false)
  const [address, setAddress] = useState(patient.address ?? '')
  const [nextOfKin, setNextOfKin] = useState(patient.next_of_kin ?? '')
  const [sharedPhoneRemark, setSharedPhoneRemark] = useState(false)
  const [errors, setErrors] = useState<{
    fullName?: string
    sex?: string
    age?: string
    server?: string
  }>({})

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void findSharedPhonePatient(hospitalCode, phone, patient.id).then(
        (hasShared) => {
          if (!cancelled) setSharedPhoneRemark(hasShared)
        },
      )
    }, 60)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, hospitalCode, phone, patient.id])

  const sexOptions: ChoiceOption<'female' | 'male'>[] = [
    { value: 'female', label: t('patients:sexFemale') },
    { value: 'male', label: t('patients:sexMale') },
  ]
  const ageUnitOptions: ChoiceOption<'years' | 'months'>[] = [
    { value: 'years', label: t('patients:ageUnitYears') },
    { value: 'months', label: t('patients:ageUnitMonths') },
  ]

  const handleSave = () => {
    const trimmedName = fullName.trim()
    const cleanAge = age.replace(/\s+/g, '').trim()
    const nextErrors: typeof errors = {}

    if (!trimmedName) nextErrors.fullName = t('patients:fullNameRequired')
    if (!sex) nextErrors.sex = t('patients:sexRequired')
    if (ageDirty || cleanAge !== '') {
      if (!cleanAge) {
        if (patient.birth_date || ageDirty) {
          nextErrors.age = t('patients:ageRequired')
        }
      } else if (!/^\d+$/.test(cleanAge) || Number(cleanAge) > 120) {
        nextErrors.age = t('patients:ageInvalid')
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    void runLocked(async () => {
      try {
        setErrors({})
        const payload: Parameters<typeof updatePatientOp>[0]['payload'] = {
          id: patient.id,
          full_name: trimmedName,
          phone: phone.trim() ? phone.trim() : null,
          sex: sex as 'female' | 'male',
          is_unknown_patient: false,
          address: address.trim() ? address.trim() : null,
          next_of_kin: nextOfKin.trim() ? nextOfKin.trim() : null,
        }
        if (ageDirty && cleanAge) {
          payload.birth_date = birthDateFromAge(Number(cleanAge), ageUnit)
          payload.birth_date_is_estimated = true
        }

        await updatePatientOp({
          hospitalCode,
          clinicId,
          staffId,
          payload,
        })
        onOpenChange(false)
        onSaved()
      } catch {
        setErrors({ server: t('patients:saveFailed') })
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('patients:editDetails')}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            handleSave()
          }}
        >
          <Field
            label={t('patients:fullNameLabel')}
            autoFocus
            maxLength={200}
            value={fullName}
            error={errors.fullName}
            onChange={(val) => {
              setFullName(val)
              if (errors.fullName)
                setErrors((p) => ({ ...p, fullName: undefined }))
            }}
          />

          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1">
              <Field
                label={t('patients:phoneOptionalLabel')}
                type="tel"
                maxLength={40}
                value={phone}
                onChange={setPhone}
              />
            </div>
            <FieldGroup label={t('patients:sexLabel')} error={errors.sex}>
              <Choice
                ariaLabel={t('patients:sexLabel')}
                options={sexOptions}
                value={sex}
                onChange={(val) => {
                  setSex(val)
                  if (errors.sex) setErrors((p) => ({ ...p, sex: undefined }))
                }}
              />
            </FieldGroup>
          </div>
          {sharedPhoneRemark ? (
            <Notice tone="info" title={t('patients:sharedPhoneRemark')} />
          ) : null}

          <div className="flex items-end gap-2">
            <Field
              label={t('patients:ageLabel')}
              type="number-formatted"
              locale={i18n.language}
              maxLength={3}
              value={age}
              error={errors.age}
              onChange={(val) => {
                setAge(val)
                setAgeDirty(true)
                if (errors.age) setErrors((p) => ({ ...p, age: undefined }))
              }}
            />
            <Choice<'years' | 'months'>
              ariaLabel={t('patients:ageUnitAria')}
              options={ageUnitOptions}
              value={ageUnit}
              onChange={(val) => {
                setAgeUnit(val)
                setAgeDirty(true)
              }}
            />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label={t('patients:addressOptionalLabel')}
              maxLength={240}
              value={address}
              onChange={setAddress}
            />
            <Field
              label={t('patients:nextOfKinOptionalLabel')}
              maxLength={200}
              value={nextOfKin}
              onChange={setNextOfKin}
            />
          </div>

          {errors.server ? <Notice tone="bad" title={errors.server} /> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="other"
              shortcut="Esc"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="submit"
              variant="main"
              shortcut="Enter"
              loading={submitting}
            >
              {t('common:actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
