import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SharedIcon,
  WsButtonSurface,
  WsField,
  WsFieldBox,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import {
  findDuplicateCandidates,
  findSharedPhonePatient,
  type DuplicateCandidateInfo,
} from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import { usePatientLines } from '@/i18n/usePatientLines'
import { SharedPhoneRemark } from '@/features/patients/SharedPhoneRemark'
import { saveNewPatientOp } from '@/sync/patientOps'
import { formatDayMonthYear } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { birthDateFromAge, checkNewPatient } from '@/rules/patients'

const NEW_PATIENT_DRAFT_SCREEN = 'patients_new'
/** A press this soon after the question appeared was meant for something else. */
const DUPLICATE_GUARD_MS = 600

export interface NewPatientPopupProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string | null
  staffId: string
  maker?: { staffId: string; fullName: string; username: string }
  deviceId?: string
  /** Name typed in the search that found nobody. */
  initialName?: string
  /** The cross, Escape or Cancel. Only Cancel has thrown the draft away. */
  onClose: () => void
  onSaved: (patient: PatientRecord) => void
  onUseExisting: (patientId: string) => void
}

export function NewPatientPopup({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  maker,
  deviceId,
  initialName,
  onClose,
  onSaved,
  onUseExisting,
}: NewPatientPopupProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const { numberSexAgeLine } = usePatientLines(timeZone)
  const useExistingRef = useRef<HTMLButtonElement>(null)
  const duplicateShownAtRef = useRef(0)
  const keyRepeatActiveRef = useRef(false)

  const [fullName, setFullName] = useState(() => initialName ?? '')
  const [phone, setPhone] = useState('')
  const [sex, setSex] = useState<'female' | 'male' | ''>('')
  const [age, setAge] = useState('')
  const [ageUnit, setAgeUnit] = useState<'years' | 'months'>('years')
  const [draftSaved, setDraftSaved] = useState(false)

  const [errors, setErrors] = useState<{
    fullName?: string
    sex?: string
    age?: string
    server?: string
  }>({})

  const [sharedPhoneRemark, setSharedPhoneRemark] = useState(false)
  const [candidates, setCandidates] = useState<DuplicateCandidateInfo[]>([])
  const [chosenCandidateId, setChosenCandidateId] = useState('')
  const [dismissedKey, setDismissedKey] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const fullNameInputRef = useRef<HTMLInputElement>(null)
  const draftTimerRef = useRef<number | null>(null)
  const pendingDraftRef = useRef<{
    hospitalCode: string
    staffId: string
    data: {
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
    }
  } | null>(null)
  const draftLoadedRef = useRef(false)
  const mountedRef = useRef(true)

  // Restore saved draft when returning (unless prefilled from Search no-match button)
  useEffect(() => {
    if (!hospitalCode || !staffId || draftLoadedRef.current) return
    draftLoadedRef.current = true
    if (initialName) return
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, NEW_PATIENT_DRAFT_SCREEN).then(
      (draft) => {
        if (cancelled || !draft) return
        if (typeof draft.data.fullName === 'string')
          setFullName(draft.data.fullName)
        if (typeof draft.data.phone === 'string') setPhone(draft.data.phone)
        if (draft.data.sex === 'female' || draft.data.sex === 'male') {
          setSex(draft.data.sex)
        }
        if (typeof draft.data.age === 'string') setAge(draft.data.age)
        setDraftSaved(true)
        if (draft.data.ageUnit === 'years' || draft.data.ageUnit === 'months') {
          setAgeUnit(draft.data.ageUnit)
        }
        window.requestAnimationFrame(() => {
          fullNameInputRef.current?.focus()
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId, initialName])

  const scheduleDraftSave = useCallback(
    (next: {
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
    }) => {
      if (!hospitalCode || !staffId) return
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
      }
      setDraftSaved(false)
      pendingDraftRef.current = {
        hospitalCode,
        staffId,
        data: next,
      }
      draftTimerRef.current = window.setTimeout(() => {
        draftTimerRef.current = null
        pendingDraftRef.current = null
        if (
          !next.fullName.trim() &&
          !next.phone.trim() &&
          !next.sex &&
          !next.age.trim()
        ) {
          void clearPersonDraft(hospitalCode, staffId, NEW_PATIENT_DRAFT_SCREEN)
          return
        }
        void savePersonDraft(
          hospitalCode,
          staffId,
          NEW_PATIENT_DRAFT_SCREEN,
          next,
        ).then(() => {
          if (mountedRef.current) setDraftSaved(true)
        })
      }, 150)
    },
    [hospitalCode, staffId],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
      }
      const pending = pendingDraftRef.current
      pendingDraftRef.current = null
      if (!pending) return
      const d = pending.data
      if (!d.fullName.trim() && !d.phone.trim() && !d.sex && !d.age.trim()) {
        void clearPersonDraft(
          pending.hospitalCode,
          pending.staffId,
          NEW_PATIENT_DRAFT_SCREEN,
        )
      } else {
        void savePersonDraft(
          pending.hospitalCode,
          pending.staffId,
          NEW_PATIENT_DRAFT_SCREEN,
          d,
        )
      }
    }
  }, [])

  // Look up potential duplicates + shared phone remark cleanly by index
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void Promise.all([
        // Families share a phone, so the number alone is only a remark.
        findDuplicateCandidates(hospitalCode, fullName, ''),
        findSharedPhonePatient(hospitalCode, phone),
      ]).then(([dups, hasSharedPhone]) => {
        if (cancelled) return
        setCandidates(dups)
        setSharedPhoneRemark(hasSharedPhone)
      })
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hospitalCode, fullName, phone])

  const candidateKey = candidates.map((c) => c.patient.id).join(',')
  const showDuplicatePanel =
    candidates.length > 0 && candidateKey !== dismissedKey

  useEffect(() => {
    if (showDuplicatePanel) {
      duplicateShownAtRef.current = performance.now()
    } else {
      duplicateShownAtRef.current = 0
    }
  }, [showDuplicatePanel, candidateKey])

  const chosenCandidate =
    candidates.find((c) => c.patient.id === chosenCandidateId) ??
    candidates[0] ??
    null

  const dropDraft = useCallback(() => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
    pendingDraftRef.current = null
    if (staffId && hospitalCode) {
      void clearPersonDraft(hospitalCode, staffId, NEW_PATIENT_DRAFT_SCREEN)
    }
  }, [staffId, hospitalCode])

  const handleCancel = () => {
    dropDraft()
    onClose()
  }

  const handleUseExisting = () => {
    if (
      !chosenCandidate ||
      keyRepeatActiveRef.current ||
      performance.now() - duplicateShownAtRef.current < DUPLICATE_GUARD_MS
    ) {
      return
    }
    dropDraft()
    onUseExisting(chosenCandidate.patient.id)
  }

  const handleSave = useCallback(() => {
    const trimmedName = fullName.trim()
    const cleanAge = age.replace(/\s+/g, '').trim()
    const problems = checkNewPatient({ fullName, sex, age })
    const nextErrors: typeof errors = {}
    if (problems.fullName) nextErrors.fullName = t('patients:fullNameRequired')
    if (problems.sex) nextErrors.sex = t('patients:sexRequired')
    if (problems.age) {
      nextErrors.age =
        problems.age === 'missing'
          ? t('patients:ageRequired')
          : t('patients:ageInvalid')
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    const birthDate = birthDateFromAge(
      Number(cleanAge),
      ageUnit,
      new Date(),
      timeZone,
    )
    const newId = crypto.randomUUID()

    void runLocked(async () => {
      try {
        setErrors({})
        if (draftTimerRef.current !== null) {
          window.clearTimeout(draftTimerRef.current)
          draftTimerRef.current = null
        }
        pendingDraftRef.current = null
        const created = await saveNewPatientOp({
          hospitalCode,
          clinicId: clinicId,
          staffId: staffId || undefined,
          maker,
          deviceId,
          expectNewRecord: true,
          payload: {
            id: newId,
            full_name: trimmedName,
            phone: phone.trim() ? phone.trim() : null,
            sex: sex as 'female' | 'male',
            birth_date: birthDate,
            birth_date_is_estimated: true,
            is_unknown_patient: false,
          },
          clearDraftScreen: NEW_PATIENT_DRAFT_SCREEN,
        })
        onSaved(created.patient)
      } catch (err) {
        const message = err instanceof Error ? err.message : ''
        setErrors({
          server:
            message === 'no_reserved_patient_numbers'
              ? t('patients:noReservedPatientNumbers')
              : t('patients:saveFailed'),
        })
      }
    })
  }, [
    fullName,
    age,
    sex,
    ageUnit,
    timeZone,
    runLocked,
    hospitalCode,
    clinicId,
    staffId,
    maker,
    deviceId,
    phone,
    onSaved,
    t,
  ])

  const change = (
    part: Partial<{
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
    }>,
  ) => {
    const next = { fullName, phone, sex, age, ageUnit, ...part }
    setFullName(next.fullName)
    setPhone(next.phone)
    setSex(next.sex)
    setAge(next.age)
    setAgeUnit(next.ageUnit)
    setErrors((prev) => ({
      ...prev,
      fullName: part.fullName === undefined ? prev.fullName : undefined,
      sex: part.sex === undefined ? prev.sex : undefined,
      age: part.age === undefined ? prev.age : undefined,
    }))
    scheduleDraftSave(next)
  }

  const submitOrAsk = () => {
    if (showDuplicatePanel) {
      useExistingRef.current?.focus()
      return
    }
    handleSave()
  }

  return (
    <Popup
      open
      size="patient"
      title={t('patients:newPatientTitle')}
      subtitle={
        showDuplicatePanel
          ? t('patients:newPopup.duplicateSub')
          : t('patients:newPopup.numberSub')
      }
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        showDuplicatePanel ? (
          <Button type="button" variant="other" onClick={handleCancel}>
            {t('common:actions.cancel')}
          </Button>
        ) : undefined
      }
      footer={
        showDuplicatePanel ? (
          <>
            <Button
              type="button"
              variant="other"
              disabled={submitting}
              onClick={() => {
                setDismissedKey(candidateKey)
                handleSave()
              }}
            >
              {t('patients:newPopup.registerAnyway')}
            </Button>
            <Button
              ref={useExistingRef}
              type="button"
              variant="main"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.repeat) {
                  keyRepeatActiveRef.current = true
                  e.preventDefault()
                }
              }}
              onKeyUp={(e) => {
                if (e.key === 'Enter') keyRepeatActiveRef.current = false
              }}
              onClick={handleUseExisting}
            >
              {t('patients:newPopup.useExisting')}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="other" onClick={handleCancel}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={submitting}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.repeat) e.preventDefault()
              }}
              onClick={handleSave}
            >
              {t('patients:savePatient')}
            </Button>
          </>
        )
      }
    >
      <form
        className="flex flex-col gap-4"
        onKeyDownCapture={(e) => {
          if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return
          if (
            e.target instanceof HTMLElement &&
            e.target.closest('[data-duplicate]')
          ) {
            return
          }
          e.preventDefault()
          e.stopPropagation()
          if (e.repeat) {
            keyRepeatActiveRef.current = true
            return
          }
          submitOrAsk()
        }}
        onKeyUpCapture={(e) => {
          if (e.key === 'Enter') keyRepeatActiveRef.current = false
        }}
        onSubmit={(e) => {
          e.preventDefault()
          submitOrAsk()
        }}
      >
        <WsField
          label={t('patients:fullNameLabel')}
          required
          inputRef={fullNameInputRef}
          autoFocus
          maxLength={200}
          value={fullName}
          error={errors.fullName}
          onChange={(val) => change({ fullName: val })}
        />
        <WsField
          label={t('patients:phoneOptionalLabel')}
          type="tel"
          maxLength={40}
          value={phone}
          onChange={(val) => change({ phone: val })}
        />
        {sharedPhoneRemark && !showDuplicatePanel ? (
          <SharedPhoneRemark />
        ) : null}
        <div className="grid gap-4 md:grid-cols-2 md:gap-6">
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
          <WsField
            label={t('patients:ageLabel')}
            required
            digitsOnly
            maxLength={3}
            value={age}
            error={errors.age}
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
        </div>

        {errors.server ? (
          <ToneArea tone="bad" compact>
            <WsText weight="bold" tone="bad" className="block">
              {errors.server}
            </WsText>
            <WsText tone="bad">{t('patients:newPopup.typedStays')}</WsText>
          </ToneArea>
        ) : null}

        {showDuplicatePanel ? (
          <div data-duplicate className="flex flex-col gap-4">
            <ToneArea tone="warn">
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <SharedIcon name="alert-circle" tone="warn" />
                  <WsText size="item" weight="bold" tone="warn">
                    {t('patients:samePersonHeading')}
                  </WsText>
                </div>
                {candidates.map((cand) => {
                  const chosen = cand.patient.id === chosenCandidate?.patient.id
                  const body = (
                    <>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <WsText size="item" weight="bold">
                          {cand.patient.full_name}
                        </WsText>
                        <WsText tone="quiet">
                          {numberSexAgeLine(cand.patient)}
                        </WsText>
                        {cand.lastVisitAt ? (
                          <WsText tone="quiet">
                            {t('patients:candidateLastVisit', {
                              date: formatDayMonthYear(
                                cand.lastVisitAt,
                                i18n.language,
                                timeZone,
                              ),
                            })}
                          </WsText>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {cand.balance > 0 ? (
                          <WsText weight="bold" tone="warn" numeric>
                            {t('patients:newPopup.owed', {
                              amount: formatMoney(
                                cand.balance,
                                currency,
                                i18n.language,
                                true,
                              ),
                            })}
                          </WsText>
                        ) : null}
                        {candidates.length > 1 && chosen ? (
                          <SharedIcon name="check" />
                        ) : null}
                      </div>
                    </>
                  )
                  return candidates.length > 1 ? (
                    <WsButtonSurface
                      key={cand.patient.id}
                      pressed={chosen}
                      onClick={() => setChosenCandidateId(cand.patient.id)}
                    >
                      {body}
                    </WsButtonSurface>
                  ) : (
                    <div
                      key={cand.patient.id}
                      className="flex items-center justify-between gap-3"
                    >
                      {body}
                    </div>
                  )
                })}
              </div>
            </ToneArea>
            <WsText tone="quiet">{t('patients:newPopup.checkFirst')}</WsText>
          </div>
        ) : draftSaved ? (
          <WsText tone="quiet">{t('patients:newPopup.draftSaved')}</WsText>
        ) : null}
      </form>
    </Popup>
  )
}
