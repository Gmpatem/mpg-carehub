import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { Button } from '@/components/ui/button'
import { PatientFinder } from '@/features/cashier/PatientFinder'
import { QuickPatientForm } from '@/features/cashier/QuickPatientForm'
import { useSubmitLock } from '@/lib/useSubmitLock'

const FORM_ID = 'identify-patient'

export interface IdentifyPatientPopupProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string | null
  staffId: string
  deviceId?: string
  billLabel: string
  excludePatientId: string | null
  onClose: () => void
  /** Moves the bill to this patient. */
  onLink: (patientId: string) => Promise<void>
}

/** Says who the patient of an emergency or walk-in bill is, afterwards. */
export function IdentifyPatientPopup({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  deviceId,
  billLabel,
  excludePatientId,
  onClose,
  onLink,
}: IdentifyPatientPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])
  const [tab, setTab] = useState<'existing' | 'new'>('existing')
  const [selectedId, setSelectedId] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  return (
    <Popup
      open
      size="md"
      title={t('cashier:ws.identifyTitle')}
      subtitle={billLabel}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          {tab === 'existing' ? (
            <Button
              type="button"
              variant="main"
              disabled={!selectedId}
              loading={submitting}
              onClick={() => void runLocked(() => onLink(selectedId))}
            >
              {t('cashier:ws.linkPatient')}
            </Button>
          ) : (
            <Button type="submit" form={FORM_ID} variant="main">
              {t('cashier:ws.registerAndLink')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segment<'existing' | 'new'>
          ariaLabel={t('cashier:ws.identifyTitle')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'existing', label: t('cashier:ws.findExisting') },
            { value: 'new', label: t('cashier:ws.registerNew') },
          ]}
        />
        {tab === 'existing' ? (
          <PatientFinder
            hospitalCode={hospitalCode}
            timeZone={timeZone}
            currency={currency}
            excludeId={excludePatientId}
            selectedId={selectedId || '-'}
            limit={5}
            showDebt={false}
            onPick={(p) => setSelectedId(p.id)}
          />
        ) : (
          <QuickPatientForm
            formId={FORM_ID}
            hospitalCode={hospitalCode}
            clinicId={clinicId}
            timeZone={timeZone}
            staffId={staffId}
            deviceId={deviceId}
            onReady={onLink}
          />
        )}
      </div>
    </Popup>
  )
}
