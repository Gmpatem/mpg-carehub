import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import {
  BodyText,
  FactRow,
  HelpText,
  InlineLink,
  SectionHeading,
} from '@/components/shared/Text'
import { BRAND } from '@/config/brand'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalDevices } from '@/db/devices'

const WHO_CC_BY_URL = 'https://creativecommons.org/licenses/by/3.0/igo/'

export default function AboutSection() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation('settings')
  const devicesSnap = useHospitalDevices(normalizedCode)

  const computerLabel = devicesSnap?.currentComputer?.label || t('about.notSet')

  return (
    <div className="flex flex-col gap-4">
      <SectionCard>
        <div className="flex flex-col gap-3">
          <SectionHeading>{BRAND.productName}</SectionHeading>
          <FactRow
            label={t('about.versionLabel')}
            value={t('about.versionValue')}
            numeric
          />
          <FactRow label={t('about.computerLabel')} value={computerLabel} />
          <FactRow
            label={t('about.hospitalCodeLabel')}
            value={normalizedCode}
          />
        </div>
      </SectionCard>

      <Notice
        tone="info"
        title={t('about.medicalRecordTitle')}
        body={t('about.medicalRecordBody')}
      />

      <SectionCard>
        <HelpText>
          {t('about.whoPrefix')}
          <InlineLink href={WHO_CC_BY_URL}>{t('about.whoLicense')}</InlineLink>
          {t('about.whoSuffix')}
        </HelpText>
      </SectionCard>

      <SectionCard>
        <div className="flex flex-col gap-2">
          <SectionHeading>{t('about.whatsNextTitle')}</SectionHeading>
          <BodyText>{t('about.nextLab')}</BodyText>
          <BodyText>{t('about.nextInsurance')}</BodyText>
          <BodyText>{t('about.nextCharts')}</BodyText>
        </div>
      </SectionCard>
    </div>
  )
}
