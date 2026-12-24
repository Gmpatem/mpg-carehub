import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { PinField } from '@/components/shared/PinField'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { saveStaffPin } from '@/sync/auth'

export interface ChoosePinPageProps {
  hospitalCode: string
  staffId: string
  onCancel?: () => void
  onSaved: () => void
}

export function ChoosePinPage({
  hospitalCode,
  staffId,
  onCancel,
  onSaved,
}: ChoosePinPageProps) {
  const { t } = useTranslation(['auth', 'common'])
  const [firstPin, setFirstPin] = useState('')
  const [secondPin, setSecondPin] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)

  const handleConfirmComplete = async (typedSecond: string) => {
    if (typedSecond !== firstPin) {
      setFirstPin('')
      setSecondPin('')
      setError(t('auth:choosePinMismatch'))
      return
    }
    setSaving(true)
    await saveStaffPin(hospitalCode, staffId, firstPin)
    setSaving(false)
    onSaved()
  }

  return (
    <CenteredCard width="login" title={t('auth:choosePinTitle')}>
      <div className="flex flex-col items-center gap-3">
        <PinField
          label=""
          value={firstPin}
          error={error}
          disabled={saving}
          autoFocus
          onChange={(val) => {
            setFirstPin(val)
            if (error) setError(undefined)
          }}
        />
        <HelpText>{t('auth:choosePinHelp')}</HelpText>

        <div className="flex min-h-24 flex-col items-center">
          {firstPin.length === 4 ? (
            <PinField
              label={t('auth:choosePinConfirmLabel')}
              value={secondPin}
              disabled={saving}
              autoFocus
              onChange={(val) => {
                setSecondPin(val)
              }}
              onComplete={(val) => {
                void handleConfirmComplete(val)
              }}
            />
          ) : null}
        </div>
      </div>

      {onCancel ? (
        <Button type="button" variant="other" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
      ) : null}
    </CenteredCard>
  )
}
