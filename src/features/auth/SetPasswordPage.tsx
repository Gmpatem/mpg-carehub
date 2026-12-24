import * as React from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Field } from '@/components/shared/Field'
import { Notice } from '@/components/shared/Notice'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import type { ClinicRecord, StaffRecord } from '@/db/types'
import { submitOwnPasswordChange } from '@/sync/auth'

export interface SetPasswordPageProps {
  hospitalCode: string
  username: string
  /** Provided automatically after a one-time password login; absent when changing voluntarily from Person menu. */
  initialOldPassword?: string
  tempAccessToken?: string
  staffId?: string
  isForcedFirstLogin: boolean
  onBack?: () => void
  onComplete: (result: {
    staff: StaffRecord
    clinic: ClinicRecord
    hasPin: boolean
  }) => void
}

export function SetPasswordPage({
  hospitalCode,
  username,
  initialOldPassword,
  tempAccessToken,
  staffId,
  isForcedFirstLogin,
  onBack,
  onComplete,
}: SetPasswordPageProps) {
  const { t } = useTranslation(['auth', 'common'])
  const newPwRef = useRef<HTMLInputElement>(null)

  const [oldPassword, setOldPassword] = useState(initialOldPassword ?? '')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [newPwError, setNewPwError] = useState<string | undefined>()
  const [confirmError, setConfirmError] = useState<string | undefined>()
  const [bannerError, setBannerError] = useState<string | undefined>()
  const { submitting, runLocked } = useSubmitLock()

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault()
    setNewPwError(undefined)
    setConfirmError(undefined)
    setBannerError(undefined)

    if (newPassword.length < 8) {
      setNewPwError(t('auth:passwordTooShort'))
      newPwRef.current?.focus()
      return
    }
    if (newPassword !== confirmPassword) {
      setConfirmError(t('auth:passwordMismatch'))
      return
    }
    if (oldPassword && newPassword === oldPassword) {
      setNewPwError(t('auth:passwordSameAsOld'))
      newPwRef.current?.focus()
      return
    }

    const res = await runLocked(() =>
      submitOwnPasswordChange({
        hospitalCode,
        username,
        oldPassword,
        newPassword,
        accessToken: tempAccessToken,
        staffId,
      }),
    )
    if (!res) return

    if (res.status === 'ok') {
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
      onComplete({
        staff: res.staff,
        clinic: res.clinic,
        hasPin: res.hasPin,
      })
      return
    }

    if (res.isNetwork) {
      setBannerError(t('auth:offlineFirstLoginBody'))
    } else if (res.message.toLowerCase().includes('different')) {
      setNewPwError(t('auth:passwordSameAsOld'))
    } else {
      setBannerError(t('auth:wrongCredentials'))
    }
  }

  return (
    <CenteredCard width="login" title={t('auth:setPasswordTitle')}>
      <BodyText>
        {isForcedFirstLogin
          ? t('auth:setPasswordFirstBody')
          : t('auth:setPasswordChangeBody')}
      </BodyText>

      {bannerError ? <Notice tone="bad" title={bannerError} /> : null}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {!isForcedFirstLogin && initialOldPassword === undefined ? (
          <Field
            label={t('auth:currentPasswordLabel')}
            type="password"
            value={oldPassword}
            autoFocus
            showPasswordLabel={t('common:actions.showPassword')}
            hidePasswordLabel={t('common:actions.hidePassword')}
            onChange={setOldPassword}
          />
        ) : null}

        <Field
          inputRef={newPwRef}
          label={t('auth:newPasswordLabel')}
          type="password"
          help={t('auth:passwordTooShort')}
          error={newPwError}
          value={newPassword}
          autoFocus={isForcedFirstLogin || initialOldPassword !== undefined}
          showPasswordLabel={t('common:actions.showPassword')}
          hidePasswordLabel={t('common:actions.hidePassword')}
          onChange={(val) => {
            setNewPassword(val)
            if (newPwError) setNewPwError(undefined)
          }}
        />

        <Field
          label={t('auth:typeAgainLabel')}
          type="password"
          error={confirmError}
          value={confirmPassword}
          showPasswordLabel={t('common:actions.showPassword')}
          hidePasswordLabel={t('common:actions.hidePassword')}
          onChange={(val) => {
            setConfirmPassword(val)
            if (confirmError) setConfirmError(undefined)
          }}
        />

        <Button
          type="submit"
          variant="main"
          size="lg"
          shortcut="Enter"
          loading={submitting}
          loadingLabel={t('auth:savingPassword')}
        >
          {t('auth:savePassword')}
        </Button>

        {!isForcedFirstLogin && onBack ? (
          <Button type="button" variant="other" onClick={onBack}>
            {t('common:actions.cancel')}
          </Button>
        ) : null}
      </form>
    </CenteredCard>
  )
}
