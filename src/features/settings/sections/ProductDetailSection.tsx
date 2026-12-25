import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'

export default function ProductDetailSection() {
  const { t } = useTranslation('settings')
  return <EmptyState title={t('tabs.prices')} body={t('sectionPlaceholder')} />
}
