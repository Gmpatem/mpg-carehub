import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsField, WsFieldBox, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  findDuplicateCandidates,
  type DuplicateCandidateInfo,
} from '@/db/patients'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatDayMonthYear } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { birthDateFromAge, checkNewPatient } from '@/rules/patients'
import { saveNewPatientOp } from '@/sync/patientOps'

const QUESTION_DELAY_MS = 600

export interface QuickPatientFormProps {
  /** Lets a button in the footer of the pop-up send this form. */
  formId: string
  hospitalCode: string
  clinicId: string
  timeZone: string | null
  staffId: string
  deviceId?: string
  initialName?: string
  /** Shown inside the form; left out when the footer has the button. */
  submitLabel?: string
  onReady: (patientId: string) => void | Promise<void>
  /** The person was registered already; without it, onReady is told. */
  onUseExisting?: (patientId: string) => void
}

/** The few fields that register a patient without leaving the bill. */
export function QuickPatientForm({
  formId,
  hospitalCode,
  clinicId,
  timeZone,
  staffId,
  deviceId,
  initialName = '',
  submitLabel,
  onReady,
  onUseExisting,
}: QuickPatientFormProps) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const { numberSexAgeLine } = usePatientLines(timeZone)
  const [fullName, setFullName] = useState(initialName)
  const [phone, setPhone] = useState('')
  const [sex, setSex] = useState<'female' | 'male' | ''>('')
  const [age, setAge] = useState('')
  const [ageUnit, setAgeUnit] = useState<'years' | 'months'>('years')
  const [pressed, setPressed] = useState(false)
  const [failure, setFailure] = useState('')
  const [candidate, setCandidate] = useState<DuplicateCandidateInfo | null>(
    null,
  )
  const [notSameId, setNotSameId] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void findDuplicateCandidates(hospitalCode, fullName, phone).then(
        (found) => {
          if (!cancelled) setCandidate(found[0] ?? null)
        },
      )
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hospitalCode, fullName, phone])

  const askSame = candidate !== null && candidate.patient.id !== notSameId
  const questionRef = useRef<HTMLDivElement>(null)
  // The question can start below the edge of the pop-up. It comes into view when
  // the person stops typing.
  useEffect(() => {
    if (!askSame) return
    const timer = window.setTimeout(
      () => questionRef.current?.scrollIntoView({ block: 'nearest' }),
      QUESTION_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [askSame, fullName, phone])
  const problems = pressed ? checkNewPatient({ fullName, sex, age }) : {}

  const save = () => {
    setPressed(true)
    const open = checkNewPatient({ fullName, sex, age })
    if (Object.keys(open).length > 0) return
    void runLocked(async () => {
      try {
        setFailure('')
        const created = await saveNewPatientOp({
          hospitalCode,
          clinicId,
          staffId,
          deviceId,
          expectNewRecord: true,
          payload: {
            id: crypto.randomUUID(),
            full_name: fullName.trim(),
            phone: phone.trim() || null,
            sex: sex as 'female' | 'male',
            birth_date: birthDateFromAge(
              Number(age),
              ageUnit,
              new Date(),
              timeZone,
            ),
            birth_date_is_estimated: true,
            is_unknown_patient: false,
          },
        })
        await onReady(created.id)
      } catch (err) {
        setFailure(
          err instanceof Error && err.message === 'no_reserved_patient_numbers'
            ? t('patients:noReservedPatientNumbers')
            : t('patients:saveFailed'),
        )
      }
    })
  }

  return (
    <form
      id={formId}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!askSame) save()
      }}
    >
      <WsField
        label={t('patients:fullNameLabel')}
        autoFocus
        maxLength={200}
        value={fullName}
        error={problems.fullName && t('patients:fullNameRequired')}
        onChange={setFullName}
      />
      <WsField
        label={t('cashier:ws.phoneIfAvailable')}
        type="tel"
        maxLength={40}
        value={phone}
        onChange={setPhone}
      />
      <WsFieldBox
        label={t('patients:sexLabel')}
        error={problems.sex && t('patients:sexRequired')}
      >
        <Segment<'female' | 'male'>
          kind="choice"
          ariaLabel={t('patients:sexLabel')}
          value={sex}
          onChange={setSex}
          options={[
            { value: 'female', label: t('patients:sexFemale') },
            { value: 'male', label: t('patients:sexMale') },
          ]}
        />
      </WsFieldBox>
      <WsField
        label={t('patients:ageLabel')}
        digitsOnly
        maxLength={3}
        value={age}
        error={
          problems.age === 'missing'
            ? t('patients:ageRequired')
            : problems.age && t('patients:ageInvalid')
        }
        onChange={setAge}
      >
        <Segment<'years' | 'months'>
          kind="choice"
          ariaLabel={t('patients:ageUnitAria')}
          value={ageUnit}
          onChange={setAgeUnit}
          options={[
            { value: 'years', label: t('patients:ageUnitYears') },
            { value: 'months', label: t('patients:ageUnitMonths') },
          ]}
        />
      </WsField>

      {failure ? (
        <ToneArea tone="bad" compact>
          <WsText tone="bad">{failure}</WsText>
        </ToneArea>
      ) : null}

      {askSame && candidate ? (
        <div ref={questionRef} className="flex flex-col gap-3">
          <ToneArea tone="warn" label={t('cashier:ws.possibleDuplicate')}>
            <div className="flex flex-col gap-1">
              <WsText size="item" weight="bold">
                {candidate.patient.full_name}
              </WsText>
              <WsText tone="quiet">
                {numberSexAgeLine(candidate.patient)}
              </WsText>
              {candidate.lastVisitAt ? (
                <WsText tone="quiet">
                  {t('patients:candidateLastVisit', {
                    date: formatDayMonthYear(
                      candidate.lastVisitAt,
                      i18n.language,
                      timeZone,
                    ),
                  })}
                </WsText>
              ) : null}
            </div>
          </ToneArea>
          <WsText weight="bold">{t('patients:samePersonHeading')}</WsText>
          <Button
            type="button"
            variant="main"
            onClick={() =>
              void (onUseExisting ?? onReady)(candidate.patient.id)
            }
          >
            {t('cashier:ws.yesUsePatient')}
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() => setNotSameId(candidate.patient.id)}
          >
            {t('cashier:ws.noRegisterNew')}
          </Button>
        </div>
      ) : (
        <>
          <WsText size="label" tone="quiet">
            {t('cashier:ws.duplicatesChecked')}
          </WsText>
          {submitLabel ? (
            <Button type="submit" variant="main" loading={submitting}>
              {submitLabel}
            </Button>
          ) : null}
        </>
      )}
    </form>
  )
}
