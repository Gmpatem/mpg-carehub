import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function ServicesSection() {
  const { t } = useTranslation('settings')
  return (
    <EmptyState title={t('tabs.services')} body={t('sectionPlaceholder')} />
  )
}
