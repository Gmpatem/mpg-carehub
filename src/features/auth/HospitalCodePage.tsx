import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Choice } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { Notice } from '@/components/shared/Notice'
import { Button } from '@/components/ui/button'
import { applyBrandColour, BRAND } from '@/config/brand'
import {
  hospitalPath,
  isValidHospitalCode,
  normalizeHospitalCode,
} from '@/config/hospital'
import { setAppLanguage, type AppLanguage } from '@/i18n'
import { loadHospitalBrand } from '@/sync/brand'

export interface HospitalCodePageProps {
  invalidAddress?: boolean
}

export function HospitalCodePage({
  invalidAddress = false,
}: HospitalCodePageProps) {
  const { t, i18n } = useTranslation(['auth', 'common'])
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [submitting, setSubmitting] = useState(false)

  const currentLang: AppLanguage = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault()
    const normalized = normalizeHospitalCode(code)
    if (!normalized) {
      setError(t('auth:hospitalCodeEmptyError'))
      return
    }
    if (!isValidHospitalCode(normalized)) {
      setError(t('auth:unknownCodeError'))
      return
    }

    setError(undefined)
    setSubmitting(true)
    const result = await loadHospitalBrand(normalized)
    setSubmitting(false)

    if (result.status === 'ok') {
      applyBrandColour(result.brand.colour)
      void navigate(hospitalPath(normalized))
    } else if (result.status === 'offline') {
      setError(t('auth:offlineCodeError'))
    } else {
      setError(t('auth:unknownCodeError'))
    }
  }

  return (
    <CenteredCard
      width="login"
      title={BRAND.productName}
      footer={BRAND.productName}
    >
      {invalidAddress ? (
        <Notice tone="warn" title={t('auth:invalidAddressNotice')} />
      ) : null}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field
          label={t('auth:hospitalCodeLabel')}
          help={t('auth:hospitalCodeHelp')}
          value={code}
          error={error}
          autoFocus
          onChange={(next) => {
            setCode(next)
            if (error) setError(undefined)
          }}
        />

        <Button
          type="submit"
          variant="main"
          size="lg"
          loading={submitting}
          loadingLabel={t('auth:opening')}
        >
          {t('auth:continue')}
        </Button>
      </form>

      <Choice<AppLanguage>
        ariaLabel={t('common:shell.languageLabel')}
        value={currentLang}
        onChange={(lang) => {
          void setAppLanguage(lang)
        }}
        options={[
          { value: 'en', label: t('common:shell.english') },
          { value: 'fr', label: t('common:shell.french') },
        ]}
      />
    </CenteredCard>
  )
}
