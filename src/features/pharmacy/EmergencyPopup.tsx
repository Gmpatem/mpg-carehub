import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsFieldBox, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { ClinicRecord } from '@/db/types'
import type { PatientTools } from '@/features/pharmacy/patientTools'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { openEmergencyVisitOp } from '@/sync/stockApply'

type Sex = 'unknown' | 'female' | 'male'

/** Opens an emergency at once, for a known patient or for an unknown one. */
export function EmergencyPopup({
  hospitalCode,
  clinic,
  staffId,
  deviceId,
  patients,
  onOpened,
  onClose,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  deviceId?: string
  patients: PatientTools
  onOpened: (visitId: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'patients', 'common'])
  const [who, setWho] = useState<'unknown' | 'find'>('unknown')
  const [sex, setSex] = useState<Sex>('unknown')
  const [problem, setProblem] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const open = (existingPatientId: string | null) =>
    void runLocked(async () => {
      try {
        const opened = await openEmergencyVisitOp({
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          deviceId,
          existingPatientId,
          unknownLabel: t('pharmacy:unknownPatient'),
          sex,
        })
        onOpened(opened.visitId)
      } catch {
        setProblem(t('patients:saveFailed'))
      }
    })

  return (
    <Popup
      open
      size="handover"
      title={t('pharmacy:emergencyDialog.title')}
      subtitle={t('pharmacy:emergencyDialog.body')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          {who === 'unknown' ? (
            <Button
              type="button"
              variant="main"
              loading={submitting}
              onClick={() => open(null)}
            >
              {t('pharmacy:emergencyDialog.unknownButton')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex min-h-64 flex-col gap-4">
        <Segment<'unknown' | 'find'>
          ariaLabel={t('pharmacy:newList.whoIsItFor')}
          value={who}
          onChange={setWho}
          options={[
            { value: 'unknown', label: t('pharmacy:unknownPatient') },
            {
              value: 'find',
              label: t('pharmacy:emergencyDialog.searchLabel'),
            },
          ]}
        />
        {who === 'unknown' ? (
          <>
            <WsFieldBox label={t('pharmacy:emergencyDialog.sexLabel')}>
              <Segment<Sex>
                kind="choice"
                ariaLabel={t('pharmacy:emergencyDialog.sexLabel')}
                value={sex}
                onChange={setSex}
                options={[
                  {
                    value: 'unknown',
                    label: t('pharmacy:emergencyDialog.sexUnknown'),
                  },
                  {
                    value: 'female',
                    label: t('pharmacy:emergencyDialog.sexFemale'),
                  },
                  {
                    value: 'male',
                    label: t('pharmacy:emergencyDialog.sexMale'),
                  },
                ]}
              />
            </WsFieldBox>
            <ToneArea tone="warn" compact>
              <WsText tone="warn">
                {t('pharmacy:emergencyDialog.detailsLater')}
              </WsText>
            </ToneArea>
          </>
        ) : (
          <patients.Finder
            hospitalCode={hospitalCode}
            timeZone={clinic.time_zone ?? null}
            currency={clinic.currency}
            showDebt={false}
            limit={5}
            onPick={(patient) => open(patient.id)}
          />
        )}
        {problem ? (
          <ToneArea tone="bad" compact>
            <WsText tone="bad">{problem}</WsText>
          </ToneArea>
        ) : null}
      </div>
    </Popup>
  )
}
