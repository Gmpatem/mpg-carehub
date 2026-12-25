import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CenteredCard } from '@/components/shared/CenteredCard'
import { HospitalMark } from '@/components/shared/HospitalMark'
import { Notice } from '@/components/shared/Notice'
import { BodyText, HelpText, SectionHeading } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import type { HospitalBrand } from '@/config/hospital'
import { useSyncSnapshot } from '@/sync/receiver'

export interface FirstDownloadPageProps {
  hospitalCode: string
  brand: HospitalBrand
  onRetry: () => void
}

export function FirstDownloadPage({
  hospitalCode,
  brand,
  onRetry,
}: FirstDownloadPageProps) {
  const { t, i18n } = useTranslation(['common'])
  const snap = useSyncSnapshot(hospitalCode)
  const [stalled, setStalled] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStalled(true)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [snap.lastSeq, snap.lastError])

  const total = Math.max(snap.serverLastSeq, snap.lastSeq, 1)
  const current = Math.min(snap.lastSeq, total)
  const percent = Math.min(100, Math.round((current / total) * 100))
  const locale = i18n.language.startsWith('fr') ? 'fr-FR' : 'en-US'
  const tableKey = snap.currentTable ?? 'patients'
  const tableLabel = t(`common:syncTables.${tableKey}`, {
    defaultValue: t('common:syncTables.patients'),
  })

  return (
    <CenteredCard width="login">
      <div className="flex flex-col items-center gap-3">
        <HospitalMark
          shortName={brand.shortName}
          fullName={brand.name}
          logoUrl={brand.logo}
          variant="login"
        />
      </div>

      <SectionHeading>{t('common:shell.downloadingTitle')}</SectionHeading>

      <BodyText numeric>
        {t('common:shell.downloadingProgress', {
          table: tableLabel,
          current: new Intl.NumberFormat(locale).format(current),
          total: new Intl.NumberFormat(locale).format(total),
        })}
      </BodyText>

      <Progress value={percent} />

      {(!snap.online && snap.phase !== 'receiving') ||
      snap.lastError ||
      stalled ? (
        <Notice
          tone="warn"
          title={t('common:shell.downloadingStalled')}
          action={
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => {
                setStalled(false)
                onRetry()
              }}
            >
              {t('common:actions.tryAgain')}
            </Button>
          }
        />
      ) : null}

      <HelpText>{t('common:shell.downloadingHelp')}</HelpText>
    </CenteredCard>
  )
}
