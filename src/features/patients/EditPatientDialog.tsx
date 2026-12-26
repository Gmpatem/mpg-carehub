import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsField, WsFieldBox, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { getHospitalDb } from '@/db/database'
import { readPersonDraft, savePersonDraft } from '@/db/drafts'
import type { PatientRecord } from '@/db/types'
import { findSharedPhonePatient } from '@/db/patients'
import { SharedPhoneRemark } from '@/features/patients/SharedPhoneRemark'
import { updatePatientOp } from '@/features/patients/patientOps'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { ageFromBirthDate, birthDateFromAge } from '@/rules/patients'

export interface EditPatientDialogProps {
  hospitalCode: string
  clinicId: string
  clinicTimeZone?: string | null
  staffId?: string
  patient: PatientRecord
  /** The cross or Escape: what was typed stays as a draft. */
  onClose: () => void
  /** Cancel: the draft goes away. */
  onCancel: () => void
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
  hospitalCode,
  clinicId,
  clinicTimeZone,
  staffId,
  patient,
  onClose,
  onCancel,
  onSaved,
}: EditPatientDialogProps) {
  const { t } = useTranslation(['patients', 'common'])
  const { submitting, runLocked } = useSubmitLock()
  const formId = useId()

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
  const lastDraftPayloadRef = useRef<Record<string, unknown> | null>(null)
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
    if (!staffId) return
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
  }, [hospitalCode, staffId, draftScreen, clinicTimeZone])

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
      lastDraftPayloadRef.current = payload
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
  }, [hospitalCode, phone, patient.id])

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
        onSaved()
      } catch {
        suppressFlushRef.current = false
        setErrors({ server: t('patients:saveFailed') })
      }
    })
  }

  const change = (
    part: Partial<{
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
      address: string
      nextOfKin: string
    }>,
  ) => {
    const next = {
      fullName,
      phone,
      sex,
      age,
      ageUnit,
      address,
      nextOfKin,
      ...part,
    }
    const touchedAge = part.age !== undefined || part.ageUnit !== undefined
    const nextDirty: DirtyFields = { ...dirtyRef.current }
    if (part.fullName !== undefined) nextDirty.fullName = true
    if (part.phone !== undefined) nextDirty.phone = true
    if (part.sex !== undefined) nextDirty.sex = true
    if (touchedAge) nextDirty.age = true
    if (part.address !== undefined) nextDirty.address = true
    if (part.nextOfKin !== undefined) nextDirty.nextOfKin = true
    dirtyRef.current = nextDirty
    setDirtyFields(nextDirty)
    setFullName(next.fullName)
    setPhone(next.phone)
    setSex(next.sex)
    setAge(next.age)
    setAgeUnit(next.ageUnit)
    setAddress(next.address)
    setNextOfKin(next.nextOfKin)
    if (touchedAge) setAgeDirty(true)
    setErrors((prev) => ({
      ...prev,
      fullName: part.fullName === undefined ? prev.fullName : undefined,
      sex: part.sex === undefined ? prev.sex : undefined,
      age: part.age === undefined ? prev.age : undefined,
    }))
    scheduleDraft({
      ...next,
      ageDirty: ageDirty || touchedAge,
      dirty: nextDirty,
    })
  }

  const stopDraftTimer = () => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
  }

  const handleClose = () => {
    // Kept for the next press on Edit details, but it does not open by itself.
    const payload = lastDraftPayloadRef.current
    suppressFlushRef.current = true
    pendingDraftPayloadRef.current = null
    stopDraftTimer()
    if (payload && staffId) {
      void savePersonDraft(hospitalCode, staffId, draftScreen, {
        ...payload,
        open: false,
      })
    }
    onClose()
  }

  const handleCancel = () => {
    suppressFlushRef.current = true
    pendingDraftPayloadRef.current = null
    stopDraftTimer()
    onCancel()
  }

  return (
    <Popup
      open
      size="edit"
      title={t('patients:editPopup.title')}
      subtitle={[
        patient.is_unknown_patient
          ? t('patients:unknownPatient')
          : patient.full_name,
        patient.patient_number,
      ]
        .filter(Boolean)
        .join(' · ')}
      closeLabel={t('common:actions.close')}
      onClose={handleClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={handleCancel}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="main"
            loading={submitting}
          >
            {t('patients:editPopup.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          handleSave()
        }}
      >
        {remoteUpdatedLabels.length > 0 ? (
          <ToneArea tone="main" compact>
            <WsText weight="bold" tone="main" className="block">
              {t('patients:remoteUpdatedNotice', {
                fields: remoteUpdatedLabels.join(', '),
              })}
            </WsText>
            <WsText tone="main">{t('patients:editPopup.remoteApplied')}</WsText>
          </ToneArea>
        ) : null}
        <WsField
          label={t('patients:fullNameLabel')}
          required
          inputRef={fullNameRef}
          autoFocus
          maxLength={200}
          value={fullName}
          error={errors.fullName}
          onChange={(val) => change({ fullName: val })}
        />
        <div className="grid gap-4 md:grid-cols-2 md:gap-6">
          <WsField
            label={t('patients:phoneOptionalLabel')}
            type="tel"
            maxLength={40}
            value={phone}
            onChange={(val) => change({ phone: val })}
          />
          <WsFieldBox
            label={t('patients:sexLabel')}
            required
            error={errors.sex}
          >
            <Segment<'female' | 'male'>
              kind="choice"
              ariaLabel={t('patients:sexLabel')}
              value={sex}
              options={[
                { value: 'female', label: t('patients:sexFemale') },
                { value: 'male', label: t('patients:sexMale') },
              ]}
              onChange={(val) => change({ sex: val })}
            />
          </WsFieldBox>
        </div>
        {sharedPhoneRemark ? <SharedPhoneRemark /> : null}
        <WsField
          label={t('patients:ageLabel')}
          digitsOnly
          maxLength={3}
          value={age}
          error={errors.age}
          className="md:w-3/5"
          onChange={(val) => change({ age: val })}
        >
          <Segment<'years' | 'months'>
            kind="choice"
            ariaLabel={t('patients:ageUnitAria')}
            value={ageUnit}
            options={[
              { value: 'years', label: t('patients:ageUnitYears') },
              { value: 'months', label: t('patients:ageUnitMonths') },
            ]}
            onChange={(val) => change({ ageUnit: val })}
          />
        </WsField>
        <div className="grid gap-4 md:grid-cols-2 md:gap-6">
          <WsField
            label={t('patients:addressOptionalLabel')}
            maxLength={240}
            value={address}
            onChange={(val) => change({ address: val })}
          />
          <WsField
            label={t('patients:nextOfKinOptionalLabel')}
            maxLength={200}
            value={nextOfKin}
            onChange={(val) => change({ nextOfKin: val })}
          />
        </div>
        {errors.server ? (
          <ToneArea tone="bad" compact>
            <WsText weight="bold" tone="bad">
              {errors.server}
            </WsText>
          </ToneArea>
        ) : null}
      </form>
    </Popup>
  )
}
