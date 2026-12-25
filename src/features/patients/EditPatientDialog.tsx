import { useCallback, useEffect, useRef, useState } from 'react'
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
import { readPersonDraft, savePersonDraft } from '@/db/drafts'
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
  const fullNameRef = useRef<HTMLInputElement>(null)
  const draftScreen = `patients_detail:${patient.id}`
  const draftTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!open || !staffId) return
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, draftScreen).then((draft) => {
      if (cancelled || !draft) return
      if (typeof draft.data.fullName === 'string')
        setFullName(draft.data.fullName)
      if (typeof draft.data.phone === 'string') setPhone(draft.data.phone)
      if (draft.data.sex === 'female' || draft.data.sex === 'male') {
        setSex(draft.data.sex)
      }
      if (typeof draft.data.age === 'string') setAge(draft.data.age)
      if (draft.data.ageUnit === 'years' || draft.data.ageUnit === 'months') {
        setAgeUnit(draft.data.ageUnit)
      }
      if (typeof draft.data.ageDirty === 'boolean') {
        setAgeDirty(draft.data.ageDirty)
      }
      if (typeof draft.data.address === 'string') setAddress(draft.data.address)
      if (typeof draft.data.nextOfKin === 'string') {
        setNextOfKin(draft.data.nextOfKin)
      }
      window.requestAnimationFrame(() => {
        fullNameRef.current?.focus()
      })
    })
    return () => {
      cancelled = true
    }
  }, [open, hospitalCode, staffId, draftScreen])

  const scheduleDraft = useCallback(
    (next: {
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
      ageDirty: boolean
      address: string
      nextOfKin: string
    }) => {
      if (!staffId) return
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
      }
      draftTimerRef.current = window.setTimeout(() => {
        draftTimerRef.current = null
        void savePersonDraft(hospitalCode, staffId, draftScreen, {
          open: true,
          ...next,
        })
      }, 100)
    },
    [hospitalCode, staffId, draftScreen],
  )

  useEffect(() => {
    return () => {
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
      }
    }
  }, [])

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

        if (draftTimerRef.current !== null) {
          window.clearTimeout(draftTimerRef.current)
          draftTimerRef.current = null
        }
        await updatePatientOp({
          hospitalCode,
          clinicId,
          staffId,
          clearDraftScreen: staffId ? draftScreen : undefined,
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
            inputRef={fullNameRef}
            autoFocus
            maxLength={200}
            value={fullName}
            error={errors.fullName}
            onChange={(val) => {
              setFullName(val)
              if (errors.fullName)
                setErrors((p) => ({ ...p, fullName: undefined }))
              scheduleDraft({
                fullName: val,
                phone,
                sex,
                age,
                ageUnit,
                ageDirty,
                address,
                nextOfKin,
              })
            }}
          />

          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-1">
              <Field
                label={t('patients:phoneOptionalLabel')}
                type="tel"
                maxLength={40}
                value={phone}
                onChange={(val) => {
                  setPhone(val)
                  scheduleDraft({
                    fullName,
                    phone: val,
                    sex,
                    age,
                    ageUnit,
                    ageDirty,
                    address,
                    nextOfKin,
                  })
                }}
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
                  scheduleDraft({
                    fullName,
                    phone,
                    sex: val,
                    age,
                    ageUnit,
                    ageDirty,
                    address,
                    nextOfKin,
                  })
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
                scheduleDraft({
                  fullName,
                  phone,
                  sex,
                  age: val,
                  ageUnit,
                  ageDirty: true,
                  address,
                  nextOfKin,
                })
              }}
            />
            <Choice<'years' | 'months'>
              ariaLabel={t('patients:ageUnitAria')}
              options={ageUnitOptions}
              value={ageUnit}
              onChange={(val) => {
                setAgeUnit(val)
                setAgeDirty(true)
                scheduleDraft({
                  fullName,
                  phone,
                  sex,
                  age,
                  ageUnit: val,
                  ageDirty: true,
                  address,
                  nextOfKin,
                })
              }}
            />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label={t('patients:addressOptionalLabel')}
              maxLength={240}
              value={address}
              onChange={(val) => {
                setAddress(val)
                scheduleDraft({
                  fullName,
                  phone,
                  sex,
                  age,
                  ageUnit,
                  ageDirty,
                  address: val,
                  nextOfKin,
                })
              }}
            />
            <Field
              label={t('patients:nextOfKinOptionalLabel')}
              maxLength={200}
              value={nextOfKin}
              onChange={(val) => {
                setNextOfKin(val)
                scheduleDraft({
                  fullName,
                  phone,
                  sex,
                  age,
                  ageUnit,
                  ageDirty,
                  address,
                  nextOfKin: val,
                })
              }}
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
