import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function StaffSection() {
  const { t } = useTranslation('settings')
  return <EmptyState title={t('tabs.staff')} body={t('sectionPlaceholder')} />
}
