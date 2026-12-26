import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { BRAND } from '@/config/brand'
import type { HospitalBrand } from '@/config/hospital'
import type { ClinicRecord, StaffRecord } from '@/db/types'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import {
  confirmReplaceMismatchHospital,
  loginWithPassword,
  type PendingHospitalMismatch,
} from '@/sync/auth'

export interface LoginPageProps {
  hospitalCode: string
  brand: HospitalBrand
  initialUsername?: string
  hasKnownPeople?: boolean
  onBackToNames?: () => void
  /** Text of the way back, when it does not lead to the names. */
  backLabel?: string
  onAuthenticated: (result: {
    staff: StaffRecord
    clinic: ClinicRecord
    hasPin: boolean
  }) => void
  onMustChangePassword: (info: {
    tempAccessToken: string
    userId: string
    username: string
    oldPassword: string
  }) => void
}

export function LoginPage({
  hospitalCode,
  brand,
  initialUsername = '',
  hasKnownPeople = false,
  onBackToNames,
  backLabel,
  onAuthenticated,
  onMustChangePassword,
}: LoginPageProps) {
  const { t, i18n } = useTranslation(['auth', 'common'])
  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const [username, setUsername] = useState(initialUsername)
  const [password, setPassword] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const [slowAttemptKey, setSlowAttemptKey] = useState<number | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [attemptKey, setAttemptKey] = useState(0)

  const slowAnswer = timedOut || (submitting && slowAttemptKey === attemptKey)

  const [fieldError, setFieldError] = useState<string | undefined>()
  const [bannerState, setBannerState] = useState<
    | { kind: 'offline' }
    | { kind: 'deactivated'; adminName: string }
    | { kind: 'wrong_hospital' }
    | null
  >(null)

  const [mismatch, setMismatch] = useState<PendingHospitalMismatch | null>(null)

  useEffect(() => {
    if (!submitting) {
      return
    }
    const timer = window.setTimeout(() => {
      setSlowAttemptKey(attemptKey)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [submitting, attemptKey])

  const submitLogin = async (event?: React.FormEvent) => {
    event?.preventDefault()
    if (!username.trim()) {
      usernameRef.current?.focus()
      return
    }
    if (!password) {
      passwordRef.current?.focus()
      return
    }

    const outcome = await runLocked(async () => {
      setFieldError(undefined)
      setBannerState(null)
      setTimedOut(false)
      setAttemptKey((k) => k + 1)
      return loginWithPassword(hospitalCode, username, password)
    })
    if (!outcome) return

    if (outcome.status === 'ok') {
      setPassword('')
      onAuthenticated({
        staff: outcome.staff,
        clinic: outcome.clinic,
        hasPin: outcome.hasPin,
      })
      return
    }

    if (outcome.status === 'must_change_password') {
      const oneTime = password
      setPassword('')
      onMustChangePassword({
        tempAccessToken: outcome.tempAccessToken,
        userId: outcome.userId,
        username: outcome.username,
        oldPassword: oneTime,
      })
      return
    }

    if (outcome.status === 'clinic_mismatch') {
      setPassword('')
      setMismatch(outcome.mismatch)
      return
    }

    if (outcome.status === 'invalid_credentials') {
      setPassword('')
      setFieldError(t('auth:wrongCredentials'))
      passwordRef.current?.focus()
      return
    }

    if (outcome.status === 'deactivated') {
      setPassword('')
      setBannerState({ kind: 'deactivated', adminName: outcome.adminName })
      return
    }

    if (outcome.status === 'wrong_hospital') {
      setPassword('')
      setBannerState({ kind: 'wrong_hospital' })
      return
    }

    if (outcome.status === 'timeout') {
      setTimedOut(true)
      return
    }

    setBannerState({ kind: 'offline' })
  }

  if (mismatch) {
    return (
      <CenteredCard
        width="login"
        title={t('auth:mismatchTitle')}
        footer={BRAND.productName}
      >
        <Notice
          tone={mismatch.pendingOpsCount > 0 ? 'bad' : 'warn'}
          title={t('auth:mismatchBody', { name: mismatch.existingClinicName })}
          body={
            mismatch.pendingOpsCount > 0 ? t('auth:mismatchBlocked') : undefined
          }
        />
        <div className="flex flex-col gap-2">
          {mismatch.pendingOpsCount === 0 ? (
            <Button
              type="button"
              variant="danger"
              size="lg"
              loading={submitting}
              onClick={async () => {
                const res = await runLocked(() =>
                  confirmReplaceMismatchHospital(hospitalCode, mismatch),
                )
                if (res?.ok) {
                  setMismatch(null)
                  onAuthenticated({
                    staff: mismatch.staff,
                    clinic: mismatch.serverClinic,
                    hasPin: res.hasPin,
                  })
                }
              }}
            >
              {t('auth:mismatchReplace')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="other"
            onClick={() => setMismatch(null)}
          >
            {t('auth:mismatchCancel')}
          </Button>
        </div>
      </CenteredCard>
    )
  }

  return (
    <CenteredCard width="login" footer={BRAND.productName}>
      <div className="flex flex-col items-center gap-2">
        <HospitalMark
          shortName={brand.shortName}
          fullName={brand.name}
          logoUrl={brand.logo}
          variant="login"
        />
      </div>

      {slowAnswer ? (
        <Notice
          tone="warn"
          title={t('auth:slowNetworkTitle')}
          body={t('auth:slowNetworkBody')}
          action={
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => void submitLogin()}
            >
              {t('common:actions.tryAgain')}
            </Button>
          }
        />
      ) : null}

      {bannerState?.kind === 'offline' ? (
        <Notice
          tone="warn"
          title={t('auth:offlineFirstLoginTitle')}
          body={t('auth:offlineFirstLoginBody')}
        />
      ) : null}

      {bannerState?.kind === 'deactivated' ? (
        <Notice
          tone="bad"
          title={t('auth:accountDeactivatedTitle')}
          body={
            bannerState.adminName
              ? t('auth:accountDeactivatedWithAdmin', {
                  name: bannerState.adminName,
                })
              : t('auth:accountDeactivatedNoAdmin')
          }
        />
      ) : null}

      {bannerState?.kind === 'wrong_hospital' ? (
        <Notice tone="bad" title={t('auth:wrongHospitalError')} />
      ) : null}

      <form onSubmit={submitLogin} className="flex flex-col gap-4">
        <Field
          inputRef={usernameRef}
          label={t('auth:usernameLabel')}
          value={username}
          autoFocus={!initialUsername}
          autoComplete="username"
          onChange={(next) => {
            setUsername(next)
            if (fieldError) setFieldError(undefined)
          }}
        />

        <Field
          inputRef={passwordRef}
          label={t('auth:passwordLabel')}
          type="password"
          value={password}
          error={fieldError}
          autoFocus={Boolean(initialUsername)}
          showPasswordLabel={t('common:actions.showPassword')}
          hidePasswordLabel={t('common:actions.hidePassword')}
          onChange={(next) => {
            setPassword(next)
            if (fieldError) setFieldError(undefined)
          }}
        />

        <Button
          type="submit"
          variant="main"
          size="lg"
          shortcut="Enter"
          loading={submitting}
          loadingLabel={t('auth:loggingIn')}
        >
          {t('auth:logIn')}
        </Button>
      </form>

      {hasKnownPeople && onBackToNames ? (
        <Button type="button" variant="other" onClick={onBackToNames}>
          {backLabel ?? t('auth:backToNames')}
        </Button>
      ) : null}

      <Choice<AppLanguage>
        ariaLabel={t('common:shell.languageLabel')}
        value={currentLang}
        equalWidth
        onChange={(lang) => {
          void setAppLanguage(lang)
        }}
        options={[
          { value: 'en', label: t('common:shell.english') },
          { value: 'fr', label: t('common:shell.french') },
        ]}
      />
      <BodyText tone="quiet" className="hidden" aria-hidden="true">
        {brand.name}
      </BodyText>
    </CenteredCard>
  )
}
