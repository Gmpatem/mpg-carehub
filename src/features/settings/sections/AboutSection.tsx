import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function AboutSection() {
  const { t } = useTranslation('settings')
  return <EmptyState title={t('tabs.about')} body={t('sectionPlaceholder')} />
}
