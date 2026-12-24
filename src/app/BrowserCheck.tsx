import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { Notice } from '@/components/shared/Notice'
import { BRAND } from '@/config/brand'

export function isSupportedBrowser(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  const chromeMatch = userAgent.match(/Chrom(?:e|ium)\/(\d+)\./)
  if (chromeMatch && Number(chromeMatch[1]) < 111) {
    return false
  }
  if (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    !CSS.supports('selector(:has(*))')
  ) {
    return false
  }
  return true
}

export function BrowserCheck({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('common')

  if (!isSupportedBrowser()) {
    return (
      <CenteredCard
        width="login"
        title={BRAND.productName}
        footer={BRAND.productName}
      >
        <Notice
          tone="warn"
          title={t('shell.unsupportedTitle')}
          body={t('shell.unsupportedBody')}
        />
      </CenteredCard>
    )
  }

  return <>{children}</>
}
