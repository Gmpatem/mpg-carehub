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
import { getHospitalDb } from '@/db/database'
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
  clinicTimeZone?: string | null
  staffId?: string
  patient: PatientRecord
  onSaved: () => void
}

type DirtyFields = {
  fullName?: boolean
  phone?: boolean
  sex?: boolean
  age?: boolean
  address?: boolean
  nextOfKin?: boolean
}

export function EditPatientDialog({
  open,
  onOpenChange,
  hospitalCode,
  clinicId,
  clinicTimeZone,
  staffId,
  patient,
  onSaved,
}: EditPatientDialogProps) {
  const { t } = useTranslation(['patients', 'common'])
  const { submitting, runLocked } = useSubmitLock()

  const initialAge = ageFromBirthDate(
    patient.birth_date,
    new Date(),
    clinicTimeZone,
  )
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
  const [dirtyFields, setDirtyFields] = useState<DirtyFields>({})
  const [remoteUpdatedLabels, setRemoteUpdatedLabels] = useState<string[]>([])
  const [sharedPhoneRemark, setSharedPhoneRemark] = useState(false)
  const [errors, setErrors] = useState<{
    fullName?: string
    sex?: string
    age?: string
    server?: string
  }>({})
  const fullNameRef = useRef<HTMLInputElement>(null)
  const prevPatientRef = useRef<PatientRecord>(patient)
  const latestPatientRef = useRef<PatientRecord>(patient)
  const dirtyRef = useRef<DirtyFields>({})
  const draftScreen = `patients_detail:${patient.id}`
  const draftTimerRef = useRef<number | null>(null)
  const pendingDraftPayloadRef = useRef<Record<string, unknown> | null>(null)
  const suppressFlushRef = useRef(false)

  useEffect(() => {
    latestPatientRef.current = patient
  }, [patient])

  useEffect(() => {
    dirtyRef.current = dirtyFields
  }, [dirtyFields])

  useEffect(() => {
    const prev = prevPatientRef.current
    if (prev === patient) return
    prevPatientRef.current = patient

    const dirty = dirtyRef.current
    const changedLabels: string[] = []
    if (prev.full_name !== patient.full_name) {
      changedLabels.push(t('patients:fullNameLabel'))
      if (!dirty.fullName) {
        setFullName(patient.is_unknown_patient ? '' : patient.full_name)
      }
    }
    if ((prev.phone ?? '') !== (patient.phone ?? '')) {
      changedLabels.push(t('patients:colPhone'))
      if (!dirty.phone) setPhone(patient.phone ?? '')
    }
    if (prev.sex !== patient.sex) {
      changedLabels.push(t('patients:colSex'))
      if (!dirty.sex) {
        setSex(
          patient.sex === 'female' || patient.sex === 'male' ? patient.sex : '',
        )
      }
    }
    if (prev.birth_date !== patient.birth_date) {
      changedLabels.push(t('patients:colAge'))
      if (!dirty.age) {
        const nextAge = ageFromBirthDate(
          patient.birth_date,
          new Date(),
          clinicTimeZone,
        )
        setAge(nextAge ? String(nextAge.value) : '')
        setAgeUnit(nextAge?.unit ?? 'years')
      }
    }
    if ((prev.address ?? '') !== (patient.address ?? '')) {
      changedLabels.push(t('patients:addressLabel'))
      if (!dirty.address) setAddress(patient.address ?? '')
    }
    if ((prev.next_of_kin ?? '') !== (patient.next_of_kin ?? '')) {
      changedLabels.push(t('patients:nextOfKinLabel'))
      if (!dirty.nextOfKin) setNextOfKin(patient.next_of_kin ?? '')
    }
    if (changedLabels.length > 0) {
      setRemoteUpdatedLabels((cur) =>
        Array.from(new Set([...cur, ...changedLabels])),
      )
    }
  }, [patient, clinicTimeZone, t])

  useEffect(() => {
    if (!open || !staffId) return
    suppressFlushRef.current = false
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, draftScreen).then((draft) => {
      if (cancelled || !draft) return
      const curPatient = latestPatientRef.current
      const d = draft.data
      const hasExplicitDirty = Boolean(
        d.dirty && typeof d.dirty === 'object' && !Array.isArray(d.dirty),
      )
      const explicitDirty = hasExplicitDirty ? (d.dirty as DirtyFields) : {}
      const restoredDirty: DirtyFields = {}

      if (hasExplicitDirty) {
        if (explicitDirty.fullName && typeof d.fullName === 'string') {
          setFullName(d.fullName)
          restoredDirty.fullName = true
        }
        if (explicitDirty.phone && typeof d.phone === 'string') {
          setPhone(d.phone)
          restoredDirty.phone = true
        }
        if (explicitDirty.sex && (d.sex === 'female' || d.sex === 'male')) {
          setSex(d.sex)
          restoredDirty.sex = true
        }
        if (explicitDirty.age) {
          if (typeof d.age === 'string') setAge(d.age)
          if (d.ageUnit === 'years' || d.ageUnit === 'months') {
            setAgeUnit(d.ageUnit)
          }
          setAgeDirty(true)
          restoredDirty.age = true
        }
        if (explicitDirty.address && typeof d.address === 'string') {
          setAddress(d.address)
          restoredDirty.address = true
        }
        if (explicitDirty.nextOfKin && typeof d.nextOfKin === 'string') {
          setNextOfKin(d.nextOfKin)
          restoredDirty.nextOfKin = true
        }
      } else {
        // Legacy draft without explicit dirty map: only mark fields differing from the saved record
        const savedFullName = curPatient.is_unknown_patient
          ? ''
          : curPatient.full_name
        if (typeof d.fullName === 'string' && d.fullName !== savedFullName) {
          setFullName(d.fullName)
          restoredDirty.fullName = true
        }
        if (
          typeof d.phone === 'string' &&
          d.phone !== (curPatient.phone ?? '')
        ) {
          setPhone(d.phone)
          restoredDirty.phone = true
        }
        const savedSex =
          curPatient.sex === 'female' || curPatient.sex === 'male'
            ? curPatient.sex
            : ''
        if ((d.sex === 'female' || d.sex === 'male') && d.sex !== savedSex) {
          setSex(d.sex)
          restoredDirty.sex = true
        }
        const curAge = ageFromBirthDate(
          curPatient.birth_date,
          new Date(),
          clinicTimeZone,
        )
        const savedAgeStr = curAge ? String(curAge.value) : ''
        const savedAgeUnit = curAge?.unit ?? 'years'
        const draftAgeStr = typeof d.age === 'string' ? d.age : savedAgeStr
        const draftAgeUnit =
          d.ageUnit === 'years' || d.ageUnit === 'months'
            ? d.ageUnit
            : savedAgeUnit
        if (
          d.ageDirty === true ||
          draftAgeStr !== savedAgeStr ||
          draftAgeUnit !== savedAgeUnit
        ) {
          setAge(draftAgeStr)
          setAgeUnit(draftAgeUnit)
          setAgeDirty(true)
          restoredDirty.age = true
        }
        if (
          typeof d.address === 'string' &&
          d.address !== (curPatient.address ?? '')
        ) {
          setAddress(d.address)
          restoredDirty.address = true
        }
        if (
          typeof d.nextOfKin === 'string' &&
          d.nextOfKin !== (curPatient.next_of_kin ?? '')
        ) {
          setNextOfKin(d.nextOfKin)
          restoredDirty.nextOfKin = true
        }
      }

      setDirtyFields(restoredDirty)
      dirtyRef.current = restoredDirty
      window.requestAnimationFrame(() => {
        fullNameRef.current?.focus()
      })
    })
    return () => {
      cancelled = true
    }
  }, [open, hospitalCode, staffId, draftScreen, clinicTimeZone])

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
      dirty: DirtyFields
    }) => {
      if (!staffId) return
      const payload: Record<string, unknown> = {
        open: true,
        dirty: next.dirty,
      }
      if (next.dirty.fullName) payload.fullName = next.fullName
      if (next.dirty.phone) payload.phone = next.phone
      if (next.dirty.sex) payload.sex = next.sex
      if (next.dirty.age || next.ageDirty) {
        payload.age = next.age
        payload.ageUnit = next.ageUnit
        payload.ageDirty = next.ageDirty
      }
      if (next.dirty.address) payload.address = next.address
      if (next.dirty.nextOfKin) payload.nextOfKin = next.nextOfKin

      pendingDraftPayloadRef.current = payload
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
      }
      draftTimerRef.current = window.setTimeout(() => {
        draftTimerRef.current = null
        pendingDraftPayloadRef.current = null
        void savePersonDraft(hospitalCode, staffId, draftScreen, payload)
      }, 40)
    },
    [hospitalCode, staffId, draftScreen],
  )

  useEffect(() => {
    const flushPending = () => {
      if (suppressFlushRef.current || !staffId) return
      const pending = pendingDraftPayloadRef.current
      if (!pending) return
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
      }
      pendingDraftPayloadRef.current = null
      void savePersonDraft(hospitalCode, staffId, draftScreen, pending)
    }
    window.addEventListener('pagehide', flushPending)
    return () => {
      window.removeEventListener('pagehide', flushPending)
      flushPending()
    }
  }, [hospitalCode, staffId, draftScreen])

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
        const latest =
          (await getHospitalDb(hospitalCode).patients.get(patient.id)) ??
          patient
        const dirty = dirtyRef.current
        const payload: Parameters<typeof updatePatientOp>[0]['payload'] = {
          id: patient.id,
          full_name: dirty.fullName ? trimmedName : latest.full_name,
          phone: dirty.phone
            ? phone.trim()
              ? phone.trim()
              : null
            : latest.phone,
          sex: dirty.sex ? (sex as 'female' | 'male') : latest.sex,
          is_unknown_patient:
            latest.is_unknown_patient && !dirty.fullName
              ? latest.is_unknown_patient
              : false,
          address: dirty.address
            ? address.trim()
              ? address.trim()
              : null
            : latest.address,
          next_of_kin: dirty.nextOfKin
            ? nextOfKin.trim()
              ? nextOfKin.trim()
              : null
            : latest.next_of_kin,
        }
        if ((dirty.age || ageDirty) && cleanAge) {
          payload.birth_date = birthDateFromAge(
            Number(cleanAge),
            ageUnit,
            new Date(),
            clinicTimeZone,
          )
          payload.birth_date_is_estimated = true
        } else if (latest.birth_date !== undefined) {
          payload.birth_date = latest.birth_date
          payload.birth_date_is_estimated = latest.birth_date_is_estimated
        }

        suppressFlushRef.current = true
        pendingDraftPayloadRef.current = null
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
        suppressFlushRef.current = false
        setErrors({ server: t('patients:saveFailed') })
      }
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          suppressFlushRef.current = true
          pendingDraftPayloadRef.current = null
          if (draftTimerRef.current !== null) {
            window.clearTimeout(draftTimerRef.current)
            draftTimerRef.current = null
          }
        }
        onOpenChange(nextOpen)
      }}
    >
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
          {remoteUpdatedLabels.length > 0 ? (
            <Notice
              tone="info"
              title={t('patients:remoteUpdatedNotice', {
                fields: remoteUpdatedLabels.join(', '),
              })}
            />
          ) : null}
          <Field
            label={t('patients:fullNameLabel')}
            inputRef={fullNameRef}
            autoFocus
            maxLength={200}
            value={fullName}
            error={errors.fullName}
            onChange={(val) => {
              const nextDirty = { ...dirtyRef.current, fullName: true }
              setDirtyFields(nextDirty)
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
                dirty: nextDirty,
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
                  const nextDirty = { ...dirtyRef.current, phone: true }
                  setDirtyFields(nextDirty)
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
                    dirty: nextDirty,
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
                  const nextDirty = { ...dirtyRef.current, sex: true }
                  setDirtyFields(nextDirty)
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
                    dirty: nextDirty,
                  })
                }}
              />
            </FieldGroup>
          </div>
          {sharedPhoneRemark ? (
            <Notice tone="info" title={t('patients:sharedPhoneRemark')} />
          ) : null}

          <Field
            label={t('patients:ageLabel')}
            type="number-formatted"
            compact
            maxLength={3}
            value={age}
            error={errors.age}
            onChange={(val) => {
              const nextDirty = { ...dirtyRef.current, age: true }
              setDirtyFields(nextDirty)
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
                dirty: nextDirty,
              })
            }}
            inline={
              <Choice<'years' | 'months'>
                ariaLabel={t('patients:ageUnitAria')}
                options={ageUnitOptions}
                value={ageUnit}
                onChange={(val) => {
                  const nextDirty = { ...dirtyRef.current, age: true }
                  setDirtyFields(nextDirty)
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
                    dirty: nextDirty,
                  })
                }}
              />
            }
          />

          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label={t('patients:addressOptionalLabel')}
              maxLength={240}
              value={address}
              onChange={(val) => {
                const nextDirty = { ...dirtyRef.current, address: true }
                setDirtyFields(nextDirty)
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
                  dirty: nextDirty,
                })
              }}
            />
            <Field
              label={t('patients:nextOfKinOptionalLabel')}
              maxLength={200}
              value={nextOfKin}
              onChange={(val) => {
                const nextDirty = { ...dirtyRef.current, nextOfKin: true }
                setDirtyFields(nextDirty)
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
                  dirty: nextDirty,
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
