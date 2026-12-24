import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'

export function ReportsPage() {
  const { t } = useTranslation('reports')
  return (
    <ListPage title={t('title')}>
      <EmptyState title={t('emptyTitle')} body={t('emptyBody')} />
    </ListPage>
  )
}
