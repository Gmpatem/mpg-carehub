import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function DrugsSection() {
  const { t } = useTranslation('settings')
  return <EmptyState title={t('tabs.drugs')} body={t('sectionPlaceholder')} />
}
