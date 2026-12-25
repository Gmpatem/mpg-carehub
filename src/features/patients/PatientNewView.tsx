import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  findDuplicateCandidates,
  findSharedPhonePatient,
  useNextPatientNumberPreview,
  type DuplicateCandidateInfo,
} from '@/db/patients'
import { saveNewPatientOp } from '@/features/patients/patientOps'
import { formatDate } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { ageFromBirthDate, birthDateFromAge } from '@/rules/patients'
import { openVisitOp } from '@/sync/cashierOps'

const NEW_PATIENT_DRAFT_SCREEN = 'patients_new'

interface NewPatientLocationState {
  initialName?: string
}

export function PatientNewView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const navigate = useNavigate()
  const location = useLocation()
  const locationState = location.state as NewPatientLocationState | null
  const isBillMode = new URLSearchParams(location.search).get('mode') === 'bill'
  const outletCtx = useOutletContext<
    | {
        activeStaffId?: string
        activeStaffName?: string
        activeStaffUsername?: string
        activeDeviceId?: string
      }
    | undefined
  >()

  const clinic = useHospitalRecord(normalizedCode)
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const nextNumberPreview = useNextPatientNumberPreview(normalizedCode)
  const yesOpenRecordRef = useRef<HTMLButtonElement>(null)
  const duplicateShownAtRef = useRef(0)
  const keyRepeatActiveRef = useRef(false)

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) setFallbackStaffId(staff.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [fullName, setFullName] = useState(
    () => locationState?.initialName ?? '',
  )
  const [phone, setPhone] = useState('')
  const [sex, setSex] = useState<'female' | 'male' | ''>('')
  const [age, setAge] = useState('')
  const [ageUnit, setAgeUnit] = useState<'years' | 'months'>('years')

  const [errors, setErrors] = useState<{
    fullName?: string
    sex?: string
    age?: string
    server?: string
  }>({})

  const [sharedPhoneRemark, setSharedPhoneRemark] = useState(false)
  const [candidates, setCandidates] = useState<DuplicateCandidateInfo[]>([])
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

  // Restore saved draft when returning (unless prefilled from Search no-match button)
  useEffect(() => {
    if (!normalizedCode || !staffId || draftLoadedRef.current) return
    draftLoadedRef.current = true
    if (locationState?.initialName) return
    let cancelled = false
    void readPersonDraft(
      normalizedCode,
      staffId,
      NEW_PATIENT_DRAFT_SCREEN,
    ).then((draft) => {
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
      window.requestAnimationFrame(() => {
        fullNameInputRef.current?.focus()
      })
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, staffId, locationState?.initialName])

  const scheduleDraftSave = useCallback(
    (next: {
      fullName: string
      phone: string
      sex: 'female' | 'male' | ''
      age: string
      ageUnit: 'years' | 'months'
    }) => {
      if (!normalizedCode || !staffId) return
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
      }
      pendingDraftRef.current = {
        hospitalCode: normalizedCode,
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
          void clearPersonDraft(
            normalizedCode,
            staffId,
            NEW_PATIENT_DRAFT_SCREEN,
          )
          return
        }
        void savePersonDraft(
          normalizedCode,
          staffId,
          NEW_PATIENT_DRAFT_SCREEN,
          next,
        )
      }, 150)
    },
    [normalizedCode, staffId],
  )

  useEffect(() => {
    return () => {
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
        findDuplicateCandidates(normalizedCode, fullName, phone),
        findSharedPhonePatient(normalizedCode, phone),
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
  }, [normalizedCode, fullName, phone])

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

  const sexOptions: ChoiceOption<'female' | 'male'>[] = useMemo(
    () => [
      { value: 'female', label: t('patients:sexFemale') },
      { value: 'male', label: t('patients:sexMale') },
    ],
    [t],
  )

  const ageUnitOptions: ChoiceOption<'years' | 'months'>[] = useMemo(
    () => [
      { value: 'years', label: t('patients:ageUnitYears') },
      { value: 'months', label: t('patients:ageUnitMonths') },
    ],
    [t],
  )

  const handleCancel = useCallback(() => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current)
      draftTimerRef.current = null
    }
    pendingDraftRef.current = null
    if (staffId && normalizedCode) {
      void clearPersonDraft(normalizedCode, staffId, NEW_PATIENT_DRAFT_SCREEN)
    }
    void navigate(
      hospitalPath(normalizedCode, isBillMode ? 'cashier' : 'patients'),
    )
  }, [staffId, normalizedCode, navigate, isBillMode])

  const openOrCreateBillForPatient = useCallback(
    async (targetPatientId: string) => {
      if (!clinic) return
      const existing = await findLatestOpenVisitForPatient(
        normalizedCode,
        targetPatientId,
      )
      if (existing) {
        void navigate(
          hospitalPath(normalizedCode, `cashier/bill/${existing.id}`),
          { replace: true },
        )
        return
      }
      const actorMaker =
        outletCtx?.activeStaffId &&
        outletCtx.activeStaffName &&
        outletCtx.activeStaffUsername
          ? {
              staffId: outletCtx.activeStaffId,
              fullName: outletCtx.activeStaffName,
              username: outletCtx.activeStaffUsername,
            }
          : undefined
      const opened = await openVisitOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: staffId || undefined,
        maker: actorMaker,
        deviceId: outletCtx?.activeDeviceId,
        patientId: targetPatientId,
      })
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`),
        { replace: true },
      )
    },
    [
      clinic,
      normalizedCode,
      navigate,
      staffId,
      outletCtx?.activeStaffId,
      outletCtx?.activeStaffName,
      outletCtx?.activeStaffUsername,
      outletCtx?.activeDeviceId,
    ],
  )

  const handleWalkInSale = useCallback(() => {
    if (!clinic) return
    void runLocked(async () => {
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
      }
      pendingDraftRef.current = null
      if (staffId) {
        void clearPersonDraft(normalizedCode, staffId, NEW_PATIENT_DRAFT_SCREEN)
      }
      const actorMaker =
        outletCtx?.activeStaffId &&
        outletCtx.activeStaffName &&
        outletCtx.activeStaffUsername
          ? {
              staffId: outletCtx.activeStaffId,
              fullName: outletCtx.activeStaffName,
              username: outletCtx.activeStaffUsername,
            }
          : undefined
      const opened = await openVisitOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: staffId || undefined,
        maker: actorMaker,
        deviceId: outletCtx?.activeDeviceId,
        patientId: null,
        isWalkIn: true,
      })
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`),
        { replace: true },
      )
    })
  }, [
    clinic,
    runLocked,
    staffId,
    normalizedCode,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffName,
    outletCtx?.activeStaffUsername,
    outletCtx?.activeDeviceId,
    navigate,
  ])

  const handleEmergencyOpenNow = useCallback(() => {
    if (!clinic) return
    void runLocked(async () => {
      if (draftTimerRef.current !== null) {
        window.clearTimeout(draftTimerRef.current)
        draftTimerRef.current = null
      }
      pendingDraftRef.current = null
      const actorMaker =
        outletCtx?.activeStaffId &&
        outletCtx.activeStaffName &&
        outletCtx.activeStaffUsername
          ? {
              staffId: outletCtx.activeStaffId,
              fullName: outletCtx.activeStaffName,
              username: outletCtx.activeStaffUsername,
            }
          : undefined
      const typedName = fullName.trim()
      const newPtId = crypto.randomUUID()
      await saveNewPatientOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: staffId || undefined,
        maker: actorMaker,
        deviceId: outletCtx?.activeDeviceId,
        expectNewRecord: true,
        payload: {
          id: newPtId,
          full_name: typedName || t('cashier:newPatient.unknownPatient'),
          phone: phone.trim() ? phone.trim() : null,
          sex: sex || 'unknown',
          birth_date: null,
          birth_date_is_estimated: false,
          is_unknown_patient: !typedName,
        },
        clearDraftScreen: NEW_PATIENT_DRAFT_SCREEN,
      })
      const opened = await openVisitOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: staffId || undefined,
        maker: actorMaker,
        deviceId: outletCtx?.activeDeviceId,
        patientId: newPtId,
        isEmergency: true,
      })
      void navigate(
        hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`),
        { replace: true },
      )
    })
  }, [
    clinic,
    runLocked,
    fullName,
    phone,
    sex,
    t,
    normalizedCode,
    staffId,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffName,
    outletCtx?.activeStaffUsername,
    outletCtx?.activeDeviceId,
    navigate,
  ])

  const handleSave = useCallback(() => {
    if (!clinic) return
    const trimmedName = fullName.trim()
    const cleanAge = age.replace(/\s+/g, '').trim()
    const nextErrors: typeof errors = {}

    if (!trimmedName) nextErrors.fullName = t('patients:fullNameRequired')
    if (!sex) nextErrors.sex = t('patients:sexRequired')
    if (!cleanAge) {
      nextErrors.age = t('patients:ageRequired')
    } else if (!/^\d+$/.test(cleanAge) || Number(cleanAge) > 120) {
      nextErrors.age = t('patients:ageInvalid')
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
        const actorMaker =
          outletCtx?.activeStaffId &&
          outletCtx.activeStaffName &&
          outletCtx.activeStaffUsername
            ? {
                staffId: outletCtx.activeStaffId,
                fullName: outletCtx.activeStaffName,
                username: outletCtx.activeStaffUsername,
              }
            : undefined
        const created = await saveNewPatientOp({
          hospitalCode: normalizedCode,
          clinicId: clinic.id,
          staffId: staffId || undefined,
          maker: actorMaker,
          deviceId: outletCtx?.activeDeviceId,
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
        if (isBillMode) {
          const opened = await openVisitOp({
            hospitalCode: normalizedCode,
            clinicId: clinic.id,
            staffId: staffId || undefined,
            maker: actorMaker,
            deviceId: outletCtx?.activeDeviceId,
            patientId: newId,
          })
          void navigate(
            hospitalPath(normalizedCode, `cashier/bill/${opened.visitId}`),
            { replace: true },
          )
          return
        }
        void navigate(hospitalPath(normalizedCode, `patients/${newId}`), {
          replace: true,
          state: { initialPatient: created.patient, initialClinic: clinic },
        })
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
    clinic,
    fullName,
    age,
    sex,
    ageUnit,
    timeZone,
    runLocked,
    normalizedCode,
    staffId,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffName,
    outletCtx?.activeStaffUsername,
    outletCtx?.activeDeviceId,
    phone,
    navigate,
    t,
    isBillMode,
  ])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCancel])

  const formatCandidateAge = (birthDate: string | null) => {
    const computed = ageFromBirthDate(birthDate, new Date(), timeZone)
    if (!computed) return t('patients:notGiven')
    return computed.unit === 'months'
      ? t('patients:ageMonths', { count: computed.value })
      : t('patients:ageYears', { count: computed.value })
  }

  const primaryCandidate = candidates[0] ?? null

  const sidePanel =
    showDuplicatePanel && primaryCandidate ? (
      <SidePanel
        title={t('patients:samePersonHeading')}
        actions={
          <div className="flex flex-col gap-2">
            <Button
              ref={yesOpenRecordRef}
              type="button"
              variant="main"
              size="lg"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.repeat) {
                  keyRepeatActiveRef.current = true
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
              onKeyUp={(e) => {
                if (e.key === 'Enter') {
                  keyRepeatActiveRef.current = false
                }
              }}
              onClick={() => {
                if (
                  keyRepeatActiveRef.current ||
                  performance.now() - duplicateShownAtRef.current < 600
                ) {
                  return
                }
                if (draftTimerRef.current !== null) {
                  window.clearTimeout(draftTimerRef.current)
                  draftTimerRef.current = null
                }
                pendingDraftRef.current = null
                if (staffId) {
                  void clearPersonDraft(
                    normalizedCode,
                    staffId,
                    NEW_PATIENT_DRAFT_SCREEN,
                  )
                }
                if (isBillMode) {
                  void runLocked(async () => {
                    await openOrCreateBillForPatient(
                      primaryCandidate.patient.id,
                    )
                  })
                  return
                }
                void navigate(
                  hospitalPath(
                    normalizedCode,
                    `patients/${primaryCandidate.patient.id}`,
                  ),
                )
              }}
            >
              {t('patients:yesOpenRecord')}
            </Button>
            <Button
              type="button"
              variant="other"
              onClick={() => {
                setDismissedKey(candidateKey)
                handleSave()
              }}
            >
              {t('patients:noRegisterNew')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <HelpText>{t('patients:samePersonHelp')}</HelpText>
          {candidates.map((cand) => (
            <div key={cand.patient.id} className="flex flex-col gap-1">
              <Separator />
              <BodyText weight="bold">{cand.patient.full_name}</BodyText>
              <HelpText>
                {[
                  cand.patient.patient_number,
                  cand.patient.sex === 'female'
                    ? t('patients:sexFemale').toLowerCase()
                    : cand.patient.sex === 'male'
                      ? t('patients:sexMale').toLowerCase()
                      : null,
                  formatCandidateAge(cand.patient.birth_date),
                ]
                  .filter(Boolean)
                  .join(', ')}
              </HelpText>
              {cand.lastVisitAt ? (
                <HelpText>
                  {t('patients:candidateLastVisit', {
                    date: formatDate(cand.lastVisitAt, i18n.language, timeZone),
                  })}
                </HelpText>
              ) : null}
              {cand.balance > 0 ? (
                <Notice
                  tone="warn"
                  title={t('patients:olderDebt', { amount: '' })}
                  action={
                    <Money
                      amount={cand.balance}
                      currency={currency}
                      locale={i18n.language}
                      showCurrency
                    />
                  }
                />
              ) : null}
            </div>
          ))}
        </div>
      </SidePanel>
    ) : (
      <SidePanel
        title={t('patients:newNumberHeading')}
        amountValue={nextNumberPreview ?? t('patients:newNumberUnavailable')}
        warnings={
          errors.server ? (
            <Notice tone="bad" title={errors.server} />
          ) : undefined
        }
        actions={
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="main"
              size="lg"
              shortcut="Enter"
              loading={submitting}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.repeat) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
              onClick={handleSave}
            >
              {isBillMode
                ? t('cashier:newPatient.saveAndOpenBill')
                : t('patients:savePatient')}
            </Button>
            <Button
              type="button"
              variant="other"
              shortcut="Esc"
              onClick={handleCancel}
            >
              {t('common:actions.cancel')}
            </Button>
          </div>
        }
      >
        <HelpText>{t('patients:newNumberHelp')}</HelpText>
      </SidePanel>
    )

  return (
    <WorkPage
      title={t('patients:newPatientTitle')}
      headerActions={
        isBillMode ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="other"
              disabled={submitting}
              onClick={handleWalkInSale}
            >
              {t('cashier:newPatient.walkInSale')}
            </Button>
            <Button
              type="button"
              variant="other"
              disabled={submitting}
              onClick={handleEmergencyOpenNow}
            >
              {t('cashier:newPatient.emergencyOpenNow')}
            </Button>
          </div>
        ) : undefined
      }
      panel={sidePanel}
    >
      <SectionCard>
        <form
          className="flex flex-col gap-4"
          onKeyDownCapture={(e) => {
            if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
              e.preventDefault()
              e.stopPropagation()
              if (e.repeat) {
                keyRepeatActiveRef.current = true
                return
              }
              if (showDuplicatePanel) {
                yesOpenRecordRef.current?.focus()
                return
              }
              handleSave()
            }
          }}
          onKeyUpCapture={(e) => {
            if (e.key === 'Enter') {
              keyRepeatActiveRef.current = false
            }
          }}
          onSubmit={(e) => {
            e.preventDefault()
            if (showDuplicatePanel) {
              yesOpenRecordRef.current?.focus()
              return
            }
            handleSave()
          }}
        >
          <Field
            label={t('patients:fullNameLabel')}
            inputRef={fullNameInputRef}
            autoFocus
            maxLength={200}
            value={fullName}
            error={errors.fullName}
            onChange={(val) => {
              setFullName(val)
              if (errors.fullName)
                setErrors((p) => ({ ...p, fullName: undefined }))
              scheduleDraftSave({ fullName: val, phone, sex, age, ageUnit })
            }}
          />

          <Field
            label={t('patients:phoneOptionalLabel')}
            type="tel"
            maxLength={40}
            value={phone}
            help={t('patients:phoneHelp')}
            onChange={(val) => {
              setPhone(val)
              scheduleDraftSave({ fullName, phone: val, sex, age, ageUnit })
            }}
          />
          {sharedPhoneRemark ? (
            <Notice tone="info" title={t('patients:sharedPhoneRemark')} />
          ) : null}

          <div className="flex flex-wrap items-start gap-6">
            <FieldGroup label={t('patients:sexLabel')} error={errors.sex}>
              <Choice
                ariaLabel={t('patients:sexLabel')}
                options={sexOptions}
                value={sex}
                onChange={(val) => {
                  setSex(val)
                  if (errors.sex) setErrors((p) => ({ ...p, sex: undefined }))
                  scheduleDraftSave({ fullName, phone, sex: val, age, ageUnit })
                }}
              />
            </FieldGroup>

            <Field
              label={t('patients:ageLabel')}
              type="number-formatted"
              compact
              maxLength={3}
              value={age}
              error={errors.age}
              onChange={(val) => {
                setAge(val)
                if (errors.age) setErrors((p) => ({ ...p, age: undefined }))
                scheduleDraftSave({
                  fullName,
                  phone,
                  sex,
                  age: val,
                  ageUnit,
                })
              }}
              inline={
                <Choice<'years' | 'months'>
                  ariaLabel={t('patients:ageUnitAria')}
                  options={ageUnitOptions}
                  value={ageUnit}
                  onChange={(val) => {
                    setAgeUnit(val)
                    scheduleDraftSave({
                      fullName,
                      phone,
                      sex,
                      age,
                      ageUnit: val,
                    })
                  }}
                />
              }
            />
          </div>
        </form>
      </SectionCard>
    </WorkPage>
  )
}
