import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function HospitalSection() {
  const { t } = useTranslation('settings')
  return (
    <EmptyState title={t('tabs.hospital')} body={t('sectionPlaceholder')} />
  )
}
