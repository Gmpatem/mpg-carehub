import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { PersonPicker } from '@/components/shared/PersonPicker'
import { PinField } from '@/components/shared/PinField'
import { BodyText, SectionHeading } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { BRAND } from '@/config/brand'
import type { HospitalBrand } from '@/config/hospital'
import type { LocalStaffAuthRecord } from '@/db/types'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import { useLockoutCountdown } from '@/lib/useLockoutCountdown'
import { needsPasswordReauth } from '@/rules/pinLockout'
import { attemptPinUnlock } from '@/sync/auth'

export interface LockScreenProps {
  hospitalCode: string
  brand: HospitalBrand
  people: readonly LocalStaffAuthRecord[]
  online: boolean
  onPersonSelected?: (person: LocalStaffAuthRecord) => void
  onUnlocked: (
    person: LocalStaffAuthRecord,
    savedRoutePath?: string | null,
  ) => void
  onSomeoneElse: (prefillUsername?: string) => void
}

export function LockScreen({
  hospitalCode,
  brand,
  people,
  online,
  onPersonSelected,
  onUnlocked,
  onSomeoneElse,
}: LockScreenProps) {
  const { t, i18n } = useTranslation(['auth', 'common'])
  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  const [pinError, setPinError] = useState<string | undefined>()
  const [overrideLockoutUntil, setOverrideLockoutUntil] = useState<
    string | null
  >(null)
  const [offlinePasswordNotice, setOfflinePasswordNotice] = useState(false)

  const selectedPerson = people.find((p) => p.staff_id === selectedId) ?? null

  const backToNames = useCallback(() => {
    setSelectedId(null)
    setPin('')
    setPinError(undefined)
    setOverrideLockoutUntil(null)
    setOfflinePasswordNotice(false)
  }, [])

  const effectiveLockoutUntil =
    overrideLockoutUntil ?? selectedPerson?.pin_lockout_until ?? null
  const { isLockedOut, formattedRemaining } = useLockoutCountdown(
    effectiveLockoutUntil,
  )

  useEffect(() => {
    if (!selectedPerson) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        backToNames()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedPerson, backToNames])

  const formatRoles = (roles: readonly string[]) =>
    roles.map((r) => t(`auth:roles.${r}`, { defaultValue: r })).join(', ')

  const isOnlineBrowser =
    online || (typeof navigator !== 'undefined' && navigator.onLine)

  const handlePasswordLink = (username: string) => {
    if (!isOnlineBrowser) {
      setOfflinePasswordNotice(true)
      return
    }
    onSomeoneElse(username)
  }

  return (
    <CenteredCard width="dialog" footer={BRAND.productName}>
      <div className="flex flex-col items-center gap-2">
        <HospitalMark
          shortName={brand.shortName}
          fullName={brand.name}
          logoUrl={brand.logo}
          variant="login"
        />
      </div>

      {!selectedPerson ? (
        <div className="flex flex-col gap-4">
          <SectionHeading>{t('auth:whoIsWorking')}</SectionHeading>

          <PersonPicker
            people={people.map((p) => ({
              id: p.staff_id,
              fullName: p.full_name,
              rolesLabel: formatRoles(p.roles),
            }))}
            onSelect={(id) => {
              setSelectedId(id)
              const person = people.find((p) => p.staff_id === id)
              if (person) onPersonSelected?.(person)
              setPin('')
              setPinError(undefined)
              setOverrideLockoutUntil(null)
              setOfflinePasswordNotice(false)
            }}
          />

          <Button type="button" variant="other" onClick={() => onSomeoneElse()}>
            {t('auth:someoneElse')}
          </Button>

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
        </div>
      ) : needsPasswordReauth(selectedPerson.last_unlocked_at) ? (
        <div className="flex flex-col items-center gap-4">
          <SectionHeading>{selectedPerson.full_name}</SectionHeading>
          <BodyText>{t('auth:inactive30DaysBody')}</BodyText>

          {offlinePasswordNotice ? (
            <Notice
              tone="warn"
              title={t('auth:passwordOfflineTitle')}
              body={t('auth:passwordOfflineBody')}
            />
          ) : null}

          <div className="flex w-full flex-col gap-2">
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={() => handlePasswordLink(selectedPerson.username)}
            >
              {t('auth:logIn')}
            </Button>
            <Button type="button" variant="other" onClick={backToNames}>
              {t('auth:backToNames')}
            </Button>
          </div>
        </div>
      ) : offlinePasswordNotice ? (
        <div className="flex flex-col items-center gap-4">
          <SectionHeading>{selectedPerson.full_name}</SectionHeading>
          <Notice
            tone="warn"
            title={t('auth:passwordOfflineTitle')}
            body={t('auth:passwordOfflineBody')}
          />
          <Button
            type="button"
            variant="other"
            className="w-full"
            onClick={backToNames}
          >
            {t('auth:backToNames')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <SectionHeading>{selectedPerson.full_name}</SectionHeading>

          <PinField
            label=""
            value={pin}
            disabled={isLockedOut}
            autoFocus={!isLockedOut}
            error={
              isLockedOut
                ? t('auth:pinLockedOut', {
                    time: formattedRemaining,
                  })
                : pinError
            }
            onChange={(val) => {
              setPin(val)
              if (pinError) setPinError(undefined)
            }}
            onComplete={async (typedPin) => {
              const res = await attemptPinUnlock(
                hospitalCode,
                selectedPerson.staff_id,
                typedPin,
              )
              if (res.status === 'ok') {
                setPin('')
                onUnlocked(res.auth, res.savedRoutePath)
                return
              }
              if (res.status === 'wrong_pin') {
                setPin('')
                setPinError(
                  t('auth:wrongPinTriesLeft', { count: res.triesLeft }),
                )
                return
              }
              if (res.status === 'locked_out') {
                setPin('')
                setOverrideLockoutUntil(res.lockoutUntil)
                return
              }
              if (
                res.status === 'needs_password_30d' ||
                res.status === 'needs_pin_setup'
              ) {
                handlePasswordLink(selectedPerson.username)
                return
              }
              backToNames()
            }}
          />

          <div className="flex w-full gap-2">
            <Button
              type="button"
              variant="other"
              className="flex-1"
              onClick={() => handlePasswordLink(selectedPerson.username)}
            >
              {isLockedOut ? t('auth:usePassword') : t('auth:forgotPin')}
            </Button>
            <Button
              type="button"
              variant="other"
              className="flex-1"
              onClick={backToNames}
            >
              {t('auth:backToNames')}
            </Button>
          </div>
        </div>
      )}
    </CenteredCard>
  )
}
