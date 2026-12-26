import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { AppIconPreview } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { HelpText, KeyBadge, NumberedSteps } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { BRAND } from '@/config/brand'
import type { HospitalBrand } from '@/config/hospital'
import type { ComputerConfig } from '@/db/types'
import {
  getAvailableDepartments,
  getDefaultDepartmentForRoles,
  getNextFreeComputerName,
  type ComputerDepartment,
} from '@/rules/computerSetup'
import {
  consumeCapturedInstallPrompt,
  getCurrentInstallState,
  markAppInstalled,
  subscribeInstallState,
  type DeferredInstallPrompt,
  type InstallMode,
} from '@/sync/device'

export interface ComputerSetupPageProps {
  hospitalCode: string
  brand: HospitalBrand
  staffRoles: readonly string[]
  hasPharmacy: boolean
  existingDevices: readonly { label: string }[]
  installMode?: InstallMode
  deferredPrompt?: DeferredInstallPrompt | null
  onSaveComputer: (input: {
    label: string
    department: ComputerDepartment
    deviceKind?: 'computer' | 'store_phone'
    existingConfig?: ComputerConfig | null
  }) => Promise<ComputerConfig>
  onFinished: (savedConfig: ComputerConfig) => void
}

export function ComputerSetupPage({
  brand,
  staffRoles,
  hasPharmacy,
  existingDevices,
  installMode: controlledMode,
  deferredPrompt: controlledPrompt,
  onSaveComputer,
  onFinished,
}: ComputerSetupPageProps) {
  const { t } = useTranslation(['auth'])
  const nameInputRef = useRef<HTMLInputElement>(null)

  const departments = getAvailableDepartments(hasPharmacy)
  const initialDept = getDefaultDepartmentForRoles(staffRoles, hasPharmacy)

  const [department, setDepartment] = useState<ComputerDepartment>(initialDept)
  const [deviceKind, setDeviceKind] = useState<'computer' | 'store_phone'>(
    'computer',
  )
  const [nameEditedManually, setNameEditedManually] = useState(false)
  const [manualName, setManualName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>()
  const [saveError, setSaveError] = useState<string | null>(null)
  const { submitting: saving, runLocked: runSaveLocked } = useSubmitLock()
  const [savedConfig, setSavedConfig] = useState<ComputerConfig | null>(null)
  const [installedLocally, setInstalledLocally] = useState(false)

  const [browserInstall, setBrowserInstall] = useState(() =>
    getCurrentInstallState(),
  )

  useEffect(() => {
    return subscribeInstallState(() => {
      setBrowserInstall(getCurrentInstallState())
    })
  }, [])

  const effectiveMode: InstallMode = installedLocally
    ? 'installed'
    : (controlledMode ?? browserInstall.mode)
  const activePrompt =
    controlledPrompt !== undefined
      ? controlledPrompt
      : browserInstall.deferredPrompt

  const suggestedName = getNextFreeComputerName(
    deviceKind === 'store_phone'
      ? t('auth:departments.store_phone')
      : t(`auth:departments.${department}`),
    existingDevices,
  )
  const displayName = nameEditedManually ? manualName : suggestedName

  const isPhone = deviceKind === 'store_phone'
  const saveComputerNow = async (
    trimmedLabel: string,
  ): Promise<ComputerConfig | null> => {
    setSaveError(null)
    try {
      const saved = await onSaveComputer(
        savedConfig
          ? {
              label: trimmedLabel,
              department,
              ...(deviceKind === 'store_phone' ? { deviceKind } : {}),
              existingConfig: savedConfig,
            }
          : {
              label: trimmedLabel,
              department,
              ...(deviceKind === 'store_phone' ? { deviceKind } : {}),
            },
      )
      setSavedConfig(saved)
      return saved
    } catch (err) {
      if (
        err instanceof Error &&
        err.message === 'unsent_ops_before_store_phone'
      ) {
        setSaveError('unsentOpsBeforeStorePhone')
      } else {
        setSaveError(isPhone ? 'phoneSaveError' : 'computerSaveError')
      }
      return null
    }
  }

  const validateName = (): string | null => {
    const trimmed = displayName.trim()
    if (!trimmed) {
      setNameError(
        t(isPhone ? 'auth:phoneNameRequired' : 'auth:computerNameRequired'),
      )
      nameInputRef.current?.focus()
      return null
    }
    setNameError(undefined)
    return trimmed
  }

  const handleInstallClick = async () => {
    await runSaveLocked(async () => {
      const trimmed = validateName()
      if (!trimmed) return

      const promptObj = activePrompt
      // Trigger Chrome install dialog synchronously inside the user gesture before awaiting storage/RPC
      const promptTriggerPromise = promptObj ? promptObj.prompt() : null
      const savePromise = saveComputerNow(trimmed)

      if (!promptObj) {
        const saved = await savePromise
        if (saved) {
          onFinished(saved)
        }
        return
      }

      try {
        await promptTriggerPromise
        const choice = await promptObj.userChoice
        consumeCapturedInstallPrompt()
        const saved = await savePromise
        if (choice.outcome === 'accepted') {
          markAppInstalled()
          setInstalledLocally(true)
          if (saved) {
            onFinished(saved)
          }
        }
      } catch {
        await savePromise
      }
    })
  }

  const handleContinueClick = async () => {
    await runSaveLocked(async () => {
      const trimmed = validateName()
      if (!trimmed) return
      const saved = await saveComputerNow(trimmed)
      if (saved) {
        onFinished(saved)
      }
    })
  }

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (effectiveMode === 'prompt_ready') {
      void handleInstallClick()
      return
    }
    void handleContinueClick()
  }

  return (
    <CenteredCard
      width="dialog"
      title={t(isPhone ? 'auth:setupPhoneTitle' : 'auth:setupComputerTitle')}
      footer={BRAND.productName}
    >
      <HelpText>{t('auth:setupComputerSubtitle')}</HelpText>

      <form className="flex flex-col gap-4" onSubmit={handleFormSubmit}>
        <Choice
          columns={2}
          ariaLabel={t(
            isPhone
              ? 'auth:setupPhoneDepartmentsAria'
              : 'auth:setupDepartmentsAria',
          )}
          value={deviceKind === 'store_phone' ? 'store_phone' : department}
          onChange={(nextChoice) => {
            if (nextChoice === 'store_phone') {
              setDeviceKind('store_phone')
              setDepartment('store')
            } else {
              setDeviceKind('computer')
              setDepartment(nextChoice as ComputerDepartment)
            }
            setNameError(undefined)
          }}
          options={[
            ...departments.map((dept) => ({
              value: dept,
              label: t(`auth:departments.${dept}`),
            })),
            ...(hasPharmacy
              ? [
                  {
                    value: 'store_phone',
                    label: t('auth:departments.store_phone'),
                  },
                ]
              : []),
          ]}
        />

        <Field
          inputRef={nameInputRef}
          label={t(isPhone ? 'auth:phoneNameLabel' : 'auth:computerNameLabel')}
          value={displayName}
          error={nameError}
          onChange={(nextValue) => {
            setNameEditedManually(true)
            setManualName(nextValue)
            if (nameError) {
              setNameError(undefined)
            }
          }}
        />

        {saveError ? (
          <Notice tone="bad" title={t(`auth:${saveError}`)} />
        ) : null}

        {effectiveMode === 'installed' ? (
          <div className="flex flex-col gap-3">
            <Notice
              tone="ok"
              title={t('auth:installDoneTitle')}
              body={t('auth:installDoneBody', { name: brand.shortName })}
            />
            <Button
              type="button"
              variant="main"
              size="lg"
              loading={saving}
              onClick={() => {
                void handleContinueClick()
              }}
            >
              {t('auth:continueToApp')}
            </Button>
          </div>
        ) : null}

        {effectiveMode === 'prompt_ready' ? (
          <div className="flex flex-col gap-3">
            <AppIconPreview
              shortName={brand.shortName}
              fullName={brand.name}
              iconUrl={brand.icon192}
              caption={t('auth:installDesktopPreview')}
            />
            <Button
              type="button"
              variant="main"
              size="lg"
              loading={saving}
              onClick={() => {
                void handleInstallClick()
              }}
            >
              {t('auth:installButton')}{' '}
              <KeyBadge>{t('auth:installShortcutKey')}</KeyBadge>
            </Button>
            <Button
              type="button"
              variant="other"
              loading={saving}
              onClick={() => {
                void handleContinueClick()
              }}
            >
              {t('auth:continueWithoutInstalling')}
            </Button>
          </div>
        ) : null}

        {effectiveMode === 'chrome_instructions' ? (
          <div className="flex flex-col gap-3">
            <AppIconPreview
              shortName={brand.shortName}
              fullName={brand.name}
              iconUrl={brand.icon192}
              caption={t('auth:installDesktopPreview')}
            />
            <NumberedSteps
              items={[
                t('auth:installStep1'),
                t('auth:installStep2'),
                t('auth:installStep3'),
              ]}
            />
            <Button
              type="button"
              variant="other"
              size="lg"
              loading={saving}
              onClick={() => {
                void handleContinueClick()
              }}
            >
              {t('auth:continueWithoutInstalling')}
            </Button>
          </div>
        ) : null}

        {effectiveMode === 'other_browser' ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warn" title={t('auth:installUseChrome')} />
            <Button
              type="button"
              variant="other"
              size="lg"
              loading={saving}
              onClick={() => {
                void handleContinueClick()
              }}
            >
              {t('auth:continueWithoutInstalling')}
            </Button>
          </div>
        ) : null}
      </form>
    </CenteredCard>
  )
}
