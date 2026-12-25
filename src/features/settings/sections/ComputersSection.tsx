import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function ComputersSection() {
  const { t } = useTranslation('settings')
  return (
    <EmptyState title={t('tabs.computers')} body={t('sectionPlaceholder')} />
  )
}
